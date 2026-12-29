import type { Engine } from 'claude-code/testing'
import type { On, ProcessRunResult, ToolCallResult } from 'claude-code'

export const CAGRI = {
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 80 },
} as const

export const UDF = '/belgeler/ornek.udf'

/**
 * Metin havuzunu ve ofsetleri yazarken kuran küçük bir UDF yazıcısı: her `y`
 * havuzun sonuna ekler ve ona bağlanan öğeyi döndürür.
 */
export function yazici() {
  let havuz = ''

  const y = (metin: string, nitelik = '', ad = 'content') => {
    const oge = `<${ad} ${nitelik} startOffset="${havuz.length}" length="${metin.length}"/>`

    havuz += metin

    return oge
  }

  return {
    y,
    /** Paragraf; UYAP gibi satır sonunu son parçanın içine koyar. */
    p: (metin: string, nitelik = '', parca = '') => `<paragraph ${nitelik}>${y(`${metin}\n`, parca)}</paragraph>`,
    ham: (metin: string) => {
      havuz += metin
    },
    xml: (ogeler: string, ek = '') =>
      `<?xml version="1.0" encoding="UTF-8"?><template format_id="1.8"><content><![CDATA[${havuz}]]></content>` +
      `<properties><pageFormat mediaSizeName="1"/></properties>${ek}<elements resolver="hvl-default">${ogeler}</elements>` +
      '<styles><style name="hvl-default" family="Times New Roman" size="12"/><style name="koyu" bold="true"/></styles></template>',
  }
}

export const cikti = (stdout: string, ek: Partial<ProcessRunResult> = {}): ProcessRunResult => ({
  exitCode: 0,
  stdout,
  stderr: '',
  isStdoutTruncated: false,
  isStderrTruncated: false,
  ...ek,
})

/** Oturumun yerine geçer: izin verilir, dosya vardır, arşivden `xml`, listesinden `uyeler` çıkar. */
export function kur(
  on: On,
  xml: string | ProcessRunResult | ((argv: readonly string[]) => ProcessRunResult),
  {
    uyeler = 'content.xml\ndocumentproperties.xml\n' as string | ProcessRunResult,
    karar = 'allow' as 'allow' | 'ask' | 'deny',
    cwd = '/kasa',
  } = {},
) {
  const argvler: (readonly string[])[] = []

  on('tool.check', () => ({ decision: karar, ...(karar === 'deny' ? { reason: 'Read(/kasa/**) yasak' } : {}) }))
  on('tool.call', (_, e) => ({
    result: {
      type: 'text',
      file: { filePath: (e as { file_path?: string }).file_path, content: 'PK', numLines: 1, startLine: 1, totalLines: 1 },
    },
    text: '     1\tPK',
  }) as ToolCallResult)
  on('fs.exists', () => ({ value: true }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false } }))
  on('session.cwd', () => ({ value: cwd }))
  on('process.run', (_, e) => {
    argvler.push(e.argv)

    const sonuc = typeof xml === 'function' ? xml(e.argv) : e.argv.includes('content.xml') ? xml : uyeler

    return { value: typeof sonuc === 'string' ? cikti(sonuc) : sonuc }
  })

  return argvler
}

export const oku = async ($: Engine, girdi: Record<string, unknown> = {}) => {
  const r = await ($.tool.call as unknown as (g: object) => Promise<ToolCallResult<'Read'>>)({
    tool: 'Read',
    file_path: UDF,
    ...girdi,
  })

  if (r.deny !== undefined || r.isError || r.result.type !== 'text') {
    throw new Error(`metin beklenirdi: ${JSON.stringify(r)}`)
  }

  return { metin: r.result.file.content, notlar: [r.context ?? []].flat().join('\n') }
}

export const PANE = {
  plugin: 'udf-onizleme',
  component: 'Pane',
  requestId: 'udf',
  props: {
    title: 'UDF — ornek.udf',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const
