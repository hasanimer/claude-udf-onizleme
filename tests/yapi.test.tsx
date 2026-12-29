import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, ProcessRunResult, ToolCallResult } from 'claude-code'

const CAGRI = {
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 80 },
} as const

const UDF = '/belgeler/ornek.udf'

/**
 * Metin havuzunu ve ofsetleri yazarken kuran küçük bir UDF yazıcısı: her `y`
 * havuzun sonuna ekler ve ona bağlanan öğeyi döndürür.
 */
function yazici() {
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

const cikti = (stdout: string, ek: Partial<ProcessRunResult> = {}): ProcessRunResult => ({
  exitCode: 0,
  stdout,
  stderr: '',
  isStdoutTruncated: false,
  isStderrTruncated: false,
  ...ek,
})

/** Oturumun yerine geçer: izin verilir, dosya vardır, arşivden `xml`, listesinden `uyeler` çıkar. */
function kur(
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

const oku = async ($: Engine, girdi: Record<string, unknown> = {}) => {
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

const PANE = {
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

const YUZEYLER = ['terminal', 'desktop', 'vscode', 'mobile'] as const

const numara = (liste: number, duzey = 1, ek = '') =>
  `Numbered="true" NumberType="NUMBER_TYPE_NUMBER_DOT" ListId="${liste}" ListLevel="${duzey}" ${ek}`

// ── Listeler ─────────────────────────────────────────────────────────────

test('liste numaraları metne yazılır; numara havuzda yok, UYAP çizerken sayar', async ($, on) => {
  const { p, xml } = yazici()

  kur(on, xml(
    p('TALEP SONUCU') +
      p('Davanın kabulüne,', numara(1)) +
      p('Alacağın;', numara(1)) +
      p('kira yönünden,', numara(1, 2)) +
      p('aidat yönünden,', numara(1, 2)) +
      p('tahsiline,', numara(1)) +
      p('Saygıyla.') +
      p('Başka liste', numara(2)) +
      p('Birinci liste sürer', numara(1)),
  ))

  expect((await oku($)).metin.split('\n')).toEqual([
    'TALEP SONUCU',
    '1. Davanın kabulüne,',
    '2. Alacağın;',
    '  a. kira yönünden,',
    '  b. aidat yönünden,',
    '3. tahsiline,',
    'Saygıyla.',
    '1. Başka liste',
    '4. Birinci liste sürer',
  ])
})

test('numara elle verilmişse oradan sürer; işaretsiz ListId ve üst düzey öğe sayımı baştan alır', async ($, on) => {
  const { p, xml } = yazici()

  kur(on, xml(
    p('x', numara(1, 1, 'NumberSetted="4"')) +
      p('x', numara(1)) +
      p('x', numara(1, 2)) +
      p('x', numara(1)) +
      p('x', numara(1, 2)) +
      p('ara', 'ListId="1"') +
      p('x', numara(1)),
  ))

  expect((await oku($)).metin.split('\n')).toEqual(['5. x', '6. x', '  a. x', '7. x', '  a. x', 'ara', '1. x'])
})

test('harfli liste Türk alfabesiyle, Roma rakamı ve ayraç biçimleri UYAP gibi yazılır', async ($, on) => {
  const { p, xml } = yazici()
  const bicim = (liste: number, tur: string) => `Numbered="true" NumberType="NUMBER_TYPE_${tur}" ListId="${liste}" ListLevel="1"`

  kur(on, xml(
    Array.from({ length: 30 }, () => p('x', bicim(1, 'CHAR_SMALL_PARANTHESE'))).join('') +
      Array.from({ length: 4 }, () => p('y', bicim(2, 'ROMAN_BIG_D_PARANTHESE'))).join('') +
      p('z', bicim(3, 'NUMBER_TRE')) +
      Array.from({ length: 4 }, () => p('w', bicim(4, 'CHAR_BIG_DOT'))).join(''),
  ))

  const satirlar = (await oku($)).metin.split('\n')

  expect(satirlar.slice(0, 5)).toEqual(['a) x', 'b) x', 'c) x', 'ç) x', 'd) x'])
  expect(satirlar.slice(28, 34)).toEqual(['z) x', 'aa) x', '(I) y', '(II) y', '(III) y', '(IV) y'])
  expect(satirlar.slice(34)).toEqual(['1- z', 'A. w', 'B. w', 'C. w', 'Ç. w'])
})

test('madde işaretleri yazılır; SecListTypeLevelN işaretin türünü belirler', async ($, on) => {
  const { p, xml } = yazici()

  kur(on, xml(
    p('daire', 'Bulleted="true" BulletType="BULLET_TYPE_ELLIPSE" ListId="1" ListLevel="1"') +
      p('kare', 'Bulleted="true" BulletType="BULLET_TYPE_ELLIPSE" ListId="1" ListLevel="2"') +
      p('ok', 'Numbered="true" SecListTypeLevel1="BULLET_TYPE_ARROW" ListId="2" ListLevel="0"'),
  ))

  expect((await oku($)).metin.split('\n')).toEqual(['● daire', '  ■ kare', '➤ ok'])
})

test('uydurma liste değerleri metni şişirmez', async ($, on) => {
  const { p, xml } = yazici()

  kur(on, xml(
    p('x', 'Numbered="true" NumberType="NUMBER_TYPE_CHAR_SMALL_DOT" ListId="1" ListLevel="1" NumberSetted="999999998"') +
      p('y', 'Numbered="true" NumberType="NUMBER_TYPE_ROMAN_BIG_DOT" ListId="2" ListLevel="99999" NumberSetted="999999998"'),
  ))

  const [bir = '', iki = ''] = (await oku($)).metin.split('\n')

  expect(bir).toBe('999999999. x')
  expect(iki.length).toBeLessThan(60)
})

// ── Tablolar, üst ve alt bilgi ───────────────────────────────────────────

const tablo = (satirlar: string[][], ek = '') =>
  `<table columnCount="${satirlar[0]?.length ?? 0}" ${ek}>${satirlar
    .map(s => `<row>${s.map(h => `<cell>${h}</cell>`).join('')}</row>`)
    .join('')}</table>`

test('tablo satırı tek satırda yazılır; hücre sınırı kaybolmaz, notu modele gider', async ($, on) => {
  const { p, xml } = yazici()

  kur(on, xml(
    p('Alacak kalemleri:') +
      tablo([
        [p('Kalem'), p('Tutar')],
        [p('Kira') + p('(2025 | 2026)'), p('12.500,00 TL')],
        [p('Aidat'), p('')],
      ]) +
      p('Toplam.'),
  ))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual([
    'Alacak kalemleri:',
    '| Kalem | Tutar |',
    '| Kira<br>(2025 \\| 2026) | 12.500,00 TL |',
    '| Aidat |  |',
    'Toplam.',
  ])
  expect(notlar).toContain('| hücre | hücre |')
})

test('bütün sayfayı taşıyan tek hücre ve çok uzun hücre satır satır kalır', async ($, on) => {
  const { p, xml } = yazici()
  const uzun = 'u'.repeat(1_500)

  kur(on, xml(tablo([[p('birinci') + p('ikinci')]]) + tablo([[p(uzun), p(uzun)]])))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual(['birinci', 'ikinci', uzun, uzun])
  expect(notlar).not.toContain('hücre |')
})

test('tabloda satır ya da hücre dışında kalan metin atılmaz, boş nesne satır açmaz', async ($, on) => {
  const { p, y, xml } = yazici()

  kur(on, xml(
    `<table>${y('\n', '', 'space')}<row><cell>${p('a')}</cell><cell>${p('b')}</cell>${p('hücre dışı')}</row>` +
      `<row><cell>${p('c')}</cell><cell>${p('d')}</cell></row>${p('satır dışı')}</table>`,
  ))

  expect((await oku($)).metin.split('\n')).toEqual(['| a | b |', 'hücre dışı', '| c | d |', 'satır dışı'])
})

test('öğe listesi metin havuzundan önce yazılmışsa belge boş sanılmaz', async ($, on) => {
  const { p, xml } = yazici()
  const tam = xml(p('DAVA DİLEKÇESİ') + p('Kabulüne,', numara(1)))
  const [havuz = ''] = /<content>[\s\S]*?<\/content>/.exec(tam) ?? []

  kur(on, tam.replace(havuz, '').replace('</template>', `${havuz}</template>`))

  expect((await oku($)).metin.split('\n')).toEqual(['DAVA DİLEKÇESİ', '1. Kabulüne,'])
})

test('ayrıştırma doğrusal kalır: iç içe yazılmış parça etiketleri hızla geçilir', async ($, on) => {
  kur(on, `<template><elements>${'<content '.repeat(300_000)}startOffset="0"></elements></template>`)

  const basla = performance.now()

  await expect(oku($)).rejects.toThrow('metin bulunamadı')
  expect(performance.now() - basla).toBeLessThan(5_000)
})

test('alt bilgi dosyada başta dursa da sona yazılır; hangi satırların gövde olmadığı söylenir', async ($, on) => {
  const { p, xml } = yazici()

  kur(on, xml(
    `<header>${p('T.C. ADALET BAKANLIĞI')}</header><footer>${p('Doğrulama kodu')}${p('Sayfa')}</footer>` +
      p('Gövde bir') +
      p('Gövde iki'),
  ))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual(['T.C. ADALET BAKANLIĞI', 'Gövde bir', 'Gövde iki', 'Doğrulama kodu', 'Sayfa'])
  expect(notlar).toContain('Satır 1-1 üst bilgi')
  expect(notlar).toContain('Satır 4-5 alt bilgi')
})

// ── Metin hiçbir durumda kaybolmaz ───────────────────────────────────────

test('hiçbir öğenin göstermediği havuz metni atılmaz, yerinde kalır', async ($, on) => {
  const { p, ham, xml } = yazici()

  ham('baştaki ')

  const bir = p('bir', numara(1))

  ham('aradaki\n')

  const iki = p('iki', numara(1))

  ham('sondaki')
  kur(on, xml(bir + iki))

  expect((await oku($)).metin.split('\n')).toEqual(['1. baştaki bir', 'aradaki', '2. iki', 'sondaki'])
})

for (const [ad, ogeler] of [
  ['örtüşen ofset', '<paragraph><content startOffset="0" length="6"/><content startOffset="3" length="8"/></paragraph>'],
  ['havuz dışına taşan ofset', '<paragraph><content startOffset="0" length="900"/></paragraph>'],
  ['havuz sırasında olmayan öğeler', '<paragraph><content startOffset="6" length="5"/></paragraph><paragraph><content startOffset="0" length="6"/></paragraph>'],
  ['kapanmayan etiket', '<paragraph><content startOffset="0" length="11"/>'],
  ['aşırı derin ağaç', `${'<x>'.repeat(50_000)}<content startOffset="0" length="11"/>${'</x>'.repeat(50_000)}`],
] as const) {
  test(`yapı güvenilmezse metin havuzdan olduğu gibi verilir: ${ad}`, async ($, on) => {
    const { ham, xml } = yazici()

    ham('bir iki\nüç\n')
    kur(on, xml(ogeler))

    const basla = performance.now()

    expect((await oku($)).metin).toBe('bir iki\nüç\n')
    expect(performance.now() - basla).toBeLessThan(5_000)
  })
}

test('ayrıştırma doğrusal kalır: binlerce nitelik binlerce paragrafa kopyalanmaz', async ($, on) => {
  const { p, xml } = yazici()
  const nitelik = Array.from({ length: 60_000 }, (_, i) => `n${i}="1"`).join(' ')

  kur(on, xml(`<kap ${nitelik}>${Array.from({ length: 20_000 }, () => p('x')).join('')}</kap>`))

  const basla = performance.now()

  expect((await oku($)).metin.startsWith('x\nx\nx')).toBe(true)
  expect(performance.now() - basla).toBeLessThan(5_000)
})

test('4 MiB kesiğinden sonra kalan metin yapının ardından eksiksiz gelir', async ($, on) => {
  const { p, y, ham, xml } = yazici()
  const bas = p('birinci', numara(1)) + p('ikinci', numara(1))
  const gorsel = `<paragraph>${y('¸', `imageData="${'A'.repeat(400)}"`, 'image')}</paragraph>`

  ham('\nkesikten sonraki ¸ paragraf\nson')

  const tam = xml(bas + gorsel)

  kur(on, cikti(tam.slice(0, tam.indexOf('AAAA') + 200), { isStdoutTruncated: true }))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual(['1. birinci', '2. ikinci', '', 'kesikten sonraki  paragraf', 'son'])
  // Kesiğin ötesi görünmüyor: sayı kesinmiş gibi söylenmez.
  expect(notlar).toContain('en az 1 görsel')
})

// ── Metinde olmayanın bildirilmesi ───────────────────────────────────────

test('görsel ve e-imza paketi baştan okumada söylenir, devam sayfasında yinelenmez', async ($, on) => {
  const { p, y, xml } = yazici()
  const argvler = kur(on, xml(p('bir') + `<paragraph>${y('¸', '', 'image')}${y('\n')}</paragraph>` + p('üç')), {
    uyeler: 'content.xml\r\nsign.sgn\r\n',
  })
  const ilk = await oku($)

  expect(ilk.notlar).toContain('1 görsel ya da barkod')
  expect(ilk.notlar).toContain('e-imza paketi var; imza doğrulanmadı')
  expect(argvler.map(a => a.slice(0, 2))).toEqual([['unzip', '-P'], ['unzip', '-Z1']])

  const devam = await oku($, { offset: 3 })

  expect(devam.metin).toBe('üç')
  expect(devam.notlar).not.toContain('görsel')
  expect(devam.notlar).not.toContain('e-imza')
  expect(argvler).toHaveLength(3)
})

test('imza listesi alınamazsa okuma yine olur, imza hakkında bir şey söylenmez', async ($, on) => {
  const { p, xml } = yazici()

  kur(on, xml(p('metin')), { uyeler: cikti('sign.sgn', { exitCode: 9 }) })

  const { metin, notlar } = await oku($)

  expect(metin).toBe('metin')
  expect(notlar).not.toContain('imza')
})

test('şablon alanı taşıyan belgede alan adının değer sanılmaması için uyarılır', async ($, on) => {
  const { y, xml } = yazici()

  kur(on, xml(`<paragraph>${y('dosyaNo\n', 'fieldName="dosyaNo"', 'field')}</paragraph>`, '<data><dosyaNo>2026/1</dosyaNo></data>'))

  expect((await oku($)).notlar).toContain('şablon alanları')
})

// ── Windows'ta arşivi açmak ──────────────────────────────────────────────

const SISTEM_TARI = 'C:\\Windows\\System32\\tar.exe'

/** Windows oturumu: hangi aracın ne döndüreceği ayrı ayrı verilir; verilmeyen araç yoktur. */
const kurWindows = (on: On, araclar: Record<string, ProcessRunResult>) =>
  kur(on, argv => {
    const sonuc = araclar[argv[0] ?? '']

    if (!sonuc) throw new Error(`spawn ${argv[0]} ENOENT`)

    return sonuc
  })

const ACILMADI = cikti('', { exitCode: 1, stderr: 'tar.exe: Error opening archive: Failed to open' })

test("Windows'ta önce sistemin tar'ı kullanılır; yol olduğu gibi gider", async ($, on) => {
  const { p, xml } = yazici()
  const argvler = kurWindows(on, { [SISTEM_TARI]: cikti(xml(p('metin'))) })
  const yol = "C:\\İndirilenler\\Ankara'dan(1).udf"

  expect((await oku($, { file_path: yol })).metin).toBe('metin')
  expect(argvler).toEqual([
    [SISTEM_TARI, '--passphrase', '-', '-xOf', yol, 'content.xml'],
    [SISTEM_TARI, '-tf', yol],
  ])
})

test("Windows'ta tar'ın açamadığı ad unzip'e düz bölüyle verilir", async ($, on) => {
  const { p, xml } = yazici()
  const argvler = kurWindows(on, { [SISTEM_TARI]: ACILMADI, unzip: cikti(xml(p('metin'))) })

  expect((await oku($, { file_path: 'C:\\Dosyalar\\dilekçe😀.udf' })).metin).toBe('metin')
  expect(argvler.slice(1)).toEqual([
    ['unzip', '-P', '', '-p', 'C:/Dosyalar/dilekçe😀.udf', 'content.xml'],
    ['unzip', '-Z1', 'C:/Dosyalar/dilekçe😀.udf'],
  ])
})

test("Windows'ta joker ya da tırnak sayılacak bir ad unzip'e hiç verilmez: başka dosyayı açabilir", async ($, on) => {
  const { p, xml } = yazici()
  const argvler = kurWindows(on, { [SISTEM_TARI]: ACILMADI, unzip: cikti(xml(p('BAŞKA DOSYA'))) })

  for (const ad of ['dava[12]', "Ankara'dan", 'x{1}']) {
    await expect(oku($, { file_path: `C:\\Dosyalar\\${ad}.udf` })).rejects.toThrow('açılamadı')
  }

  expect(argvler.map(a => a[0])).toEqual([SISTEM_TARI, SISTEM_TARI, SISTEM_TARI])
})

test("Windows'ta şifreli arşivin sebebi söylenir", async ($, on) => {
  kurWindows(on, { [SISTEM_TARI]: cikti('', { exitCode: 1, stderr: 'content.xml: Passphrase required for this entry' }) })

  await expect(oku($, { file_path: 'C:\\a.udf' })).rejects.toThrow('parola korumalı')
})

// ── Panel ────────────────────────────────────────────────────────────────

test('panel biçimi, hizayı, tabloyu ve imza bilgisini dört yüzeyde çizer', async ($, on) => {
  const { p, y, xml } = yazici()

  kur(on, xml(
    `<header>${p('ÜST BİLGİ')}</header>` +
      p('MAHKEMESİNE', 'Alignment="1"', 'resolver="koyu"') +
      `<paragraph>${y('DAVACI', 'bold="true" underline="true"')}${y(' : Ad')}${y(' SOYAD\n')}</paragraph>` +
      tablo([[p('Kalem'), p('Tutar')], [p('Kira'), p('100')]], 'columnSpans="300,100"') +
      p('İmza', 'Alignment="2"'),
  ), { uyeler: 'content.xml\nsign.sgn\n' })
  on('ui.open', () => ({ value: { isPlaced: true } }))

  expect((await $.command.run({ command: 'udf', args: UDF, ...CAGRI })).text).toContain('6 satır')

  for (const surface of YUZEYLER) {
    const ui = await $.ui.mount({ ...PANE, surface })

    await ui.drawn()
    expect((await ui.find({ type: 'Text', text: /ornek\.udf · / }))?.text).toContain('6 satır')
    expect(await ui.find({ type: 'Text', text: /^e-imza paketi var, doğrulanmadı$/ })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^ÜST BİLGİ$/ }))?.props).toMatchObject({ dimColor: true })
    expect((await ui.find({ type: 'Text', text: /^MAHKEMESİNE$/ }))?.props).toMatchObject({ bold: true })
    // Aynı biçimli komşu parçalar birleşir: satır iki parçadan oluşur.
    expect((await ui.find({ type: 'Text', text: /^DAVACI$/ }))?.props).toMatchObject({ bold: true, underline: true })
    expect(await ui.find({ type: 'Text', text: /^ : Ad SOYAD$/ })).toBeDefined()
    const kutular = await ui.findAll({ type: 'Box' })

    expect(kutular.filter(k => k.props?.borderStyle === 'round')).toHaveLength(1)
    expect(kutular.filter(k => k.props?.width === '75%')).toHaveLength(2)
    expect(kutular.filter(k => k.props?.justifyContent === 'center')).toHaveLength(1)
    expect(kutular.filter(k => k.props?.justifyContent === 'flex-end')).toHaveLength(1)
    await ui.unmount()
  }
})

for (const [ad, govde] of [
  ['her kelimesi ayrı biçimli 4 bin satır', ({ y }: ReturnType<typeof yazici>) =>
    Array.from({ length: 4_000 }, () => `<paragraph>${y('a', 'bold="true"')}${y('b')}${y('c', 'italic="true"')}${y('d\n')}</paragraph>`).join('')],
  ['3 bin satırlık tablo', ({ p }: ReturnType<typeof yazici>) =>
    tablo(Array.from({ length: 3_000 }, () => [p('a'), p('b'), p('c')]))],
  ['tek satırı bölüme sığmayan tablo', ({ p }: ReturnType<typeof yazici>) =>
    tablo([[Array.from({ length: 12_000 }, () => p('a')).join(''), p('b')]])],
  ['bin parçalı tek satır', ({ y }: ReturnType<typeof yazici>) =>
    `<paragraph>${Array.from({ length: 1_000 }, (_, i) => y('a', i % 2 ? 'bold="true"' : '')).join('')}</paragraph>`],
] as const) {
  test(`panel motorun çizim sınırını aşmaz: ${ad}`, async ($, on) => {
    const u = yazici()

    kur(on, u.xml(govde(u)))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('ui.scroll', () => ({}))

    const { text } = await $.command.run({ command: 'udf', args: UDF, ...CAGRI })
    const bolumler = Number(/(\d+) bölüm/.exec(text ?? '')?.[1] ?? 1)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

    // Motor sınırı aşan ağacı çizmez; drawn() o zaman reddeder.
    await ui.drawn()

    for (let k = 1; k < bolumler; k++) {
      await ui.press({ key: 'sonraki' })
      await ui.drawn()
    }

    expect(await ui.find({ type: 'Button', key: 'sonraki' })).toBeUndefined()
    await ui.unmount()
  })
}

// ── Sağ tık menüsü ───────────────────────────────────────────────────────

const MENU = { plugin: 'udf-onizleme', surface: 'desktop', component: 'ContextMenu' } as const

test('sağ tık: .udf bağlantısı, kodu ve seçimi panelde açılır', async ($, on) => {
  const { p, xml } = yazici()
  const argvler = kur(on, xml(p('metin')))
  let acilan = 0

  on('ui.open', () => {
    acilan += 1

    return { value: { isPlaced: true } }
  })

  for (const [props, yol] of [
    [{ link: { href: 'belgeler/dilek%C3%A7e%20v2.udf' } }, '/kasa/belgeler/dilekçe v2.udf'],
    [{ link: { href: 'file:///kasa/a.udf#L3' } }, '/kasa/a.udf'],
    [{ link: { href: 'file:///C:/Dosyalar/a.udf' } }, 'C:/Dosyalar/a.udf'],
    [{ code: { text: '/kasa/b.UDF', isBlock: false } }, '/kasa/b.UDF'],
    [{ selection: { text: ' c.udf\n' } }, '/kasa/c.udf'],
  ] as const) {
    const ui = await $.ui.mount({ ...MENU, props })

    // Kişi açılacak yolu görerek seçer.
    expect((await ui.find({ type: 'Button', key: 'udf-ac' }))?.text).toContain(yol)
    await ui.press({ key: 'udf-ac' })
    expect(argvler.filter(a => a.at(-1) === 'content.xml').at(-1)?.at(-2)).toBe(yol)
    await ui.unmount()
  }

  expect(acilan).toBe(5)
})

test('sağ tık: ağ yolu, başka şema ve .udf olmayan yer için satır yok', async ($, on) => {
  const argvler = kur(on, '')

  for (const props of [
    { link: { href: 'https://ornek.com/a.udf' } },
    { link: { href: 'file://sunucu/pay/a.udf' } },
    { link: { href: '//sunucu/pay/a.udf' } },
    { link: { href: '%5C%5Csunucu%5Cpay%5Ca.udf' } },
    { link: { href: 'a.udf.exe' } },
    { link: { href: '%E0%A4%A.udf' } },
    { code: { text: '\\\\sunucu\\pay\\a.udf', isBlock: false } },
    { code: { text: 'cp a.udf\nb.udf', isBlock: true } },
    { selection: { text: 'smb://sunucu/a.udf' } },
    { selection: { text: 'dilekçe metni' } },
  ]) {
    const ui = await $.ui.mount({ ...MENU, props })

    expect(await ui.find({ type: 'Button' })).toBeUndefined()
    await ui.unmount()
  }

  expect(argvler).toHaveLength(0)
})

test('sağ tık: Read kuralının reddettiği yol açılmaz, sebebi bildirimde yazar', async ($, on) => {
  const argvler = kur(on, '', { karar: 'deny' })
  const bildirimler: string[] = []

  on('ui.toast', (_, e) => {
    bildirimler.push(String((e as { text?: unknown }).text))

    return { value: undefined }
  })

  const ui = await $.ui.mount({ ...MENU, props: { link: { href: 'a.udf' } } })

  await ui.press({ key: 'udf-ac' })

  expect(bildirimler.join()).toContain('yasak')
  expect(argvler).toHaveLength(0)
  await ui.unmount()
})
