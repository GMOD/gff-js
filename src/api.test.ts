import { createReadStream } from 'fs'
import { readFile } from 'fs/promises'
import { Readable } from 'stream'
import { ReadableStream, WritableStream, TransformStream } from 'stream/web'
import { withFile } from 'tmp-promise'

import {
  GFFFormattingTransformer,
  GFFTransformer,
  formatSync,
  parseStringSync,
} from './api'
import { SyncFileSink } from '../test/util'

describe('GFF3 formatting', () => {
  ;['spec_eden', 'au9_scaffold_subset', 'hybrid1', 'hybrid2'].forEach(
    (file) => {
      it(`can roundtrip ${file}.gff3 with formatSync`, async () => {
        const inputGFF3 = await readFile(
          require.resolve(`../test/data/${file}.gff3`),
          'utf8',
        )

        const expectedGFF3 = (
          await readFile(
            require.resolve(`../test/data/${file}.reformatted.gff3`),
            'utf8',
          )
        ).replaceAll('###\n', '') // formatSync does not insert sync marks

        const items = parseStringSync(inputGFF3, {
          parseComments: true,
          parseDirectives: true,
        })
        const resultGFF3 = formatSync(items)
        expect(resultGFF3).toEqual(expectedGFF3)
      })

      it(`can roundtrip ${file}.gff3 with formatStream`, async () => {
        const expectedGFF3 = await readFile(
          require.resolve(`../test/data/${file}.reformatted.gff3`),
          'utf8',
        )

        const transformer = new GFFTransformer({
          parseFeatures: true,
          parseComments: true,
          parseDirectives: true,
        })
        const stream = Readable.toWeb(
          createReadStream(require.resolve(`../test/data/${file}.gff3`)),
        )
          .pipeThrough(new TransformStream(transformer))
          .pipeThrough(new TransformStream(new GFFFormattingTransformer()))
        const chunks: string[] = []
        const reader = stream.getReader()
        let result: ReadableStreamReadResult<string>
        do {
          result = await reader.read()
          if (result.value !== undefined) {
            chunks.push(result.value)
          }
        } while (!result.done)
        const resultGFF3 = chunks.join('')
        expect(resultGFF3).toEqual(expectedGFF3)
      })
    },
  )
  ;[
    'spec_eden',
    'spec_eden.no_version_directive',
    'au9_scaffold_subset',
  ].forEach((file) => {
    it(`can roundtrip ${file}.gff3 with formatStream and insertVersionDirective`, async () => {
      jest.setTimeout(1000)
      await withFile(async (tmpFile) => {
        const transformer = new GFFTransformer({
          parseComments: true,
          parseDirectives: true,
        })
        const formattingTransformer = new GFFFormattingTransformer({
          insertVersionDirective: true,
        })
        await Readable.toWeb(
          createReadStream(require.resolve(`../test/data/${file}.gff3`)),
        )
          .pipeThrough(new TransformStream(transformer))
          .pipeThrough(new TransformStream(formattingTransformer))
          .pipeTo(new WritableStream(new SyncFileSink(tmpFile.fd)))

        const resultGFF3 = await readFile(tmpFile.path, 'utf8')

        const expectedGFF3 = await readFile(
          require.resolve(`../test/data/${file}.reformatted.gff3`),
          'utf8',
        )

        expect(resultGFF3).toEqual(expectedGFF3)
      })
    })
  })
})

describe('GFF3 streaming line endings', () => {
  it.each([
    ['split CRLF', ['##gff-version 3\r', '\n']],
    ['split CRLF after an empty chunk', ['##gff-version 3\r', '', '\n']],
    ['lone CR', ['##gff-version 3\r']],
    ['CRLF followed by an empty line', ['##gff-version 3\r', '\n\n']],
  ] as const)('counts lines consistently for %s', async (_name, prefix) => {
    const errors: string[] = []
    const feature = 'chr1\tsrc\texon\t1\t2\t.\t+\t.\tParent=missing'
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of [...prefix, feature]) {
          controller.enqueue(encoder.encode(chunk))
        }
        controller.close()
      },
    }).pipeThrough(
      new TransformStream(
        new GFFTransformer({
          parseFeatures: true,
          parseSequences: false,
          errorCallback: (error) => errors.push(error),
        }),
      ),
    )
    const result: unknown[] = []
    for await (const item of stream) {
      result.push(item)
    }
    expect(result).toEqual([])
    const syncErrors: string[] = []
    parseStringSync(`${prefix.join('')}${feature}`, {
      errorCallback: (error) => syncErrors.push(error),
    })
    expect(syncErrors).toHaveLength(1)
    expect(errors).toEqual(syncErrors)
  })
})
