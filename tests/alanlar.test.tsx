import { expect, test } from 'claude-code/testing'
import { CAGRI, cikti, kur, oku, PANE, UDF, yazici } from './ortak'

/**
 * Şablon yazıcısı: alanın havuzdaki metni, UYAP'taki gibi, köşeli ayraçta adıdır.
 * Beklenen metinler UYAP Doküman Editörü 5.4.20'nin aynı kurallarla gösterdiğidir.
 */
function sablon() {
  const u = yazici()

  return {
    ...u,
    c: (metin: string, nitelik = '') => u.y(metin, nitelik),
    /** Paragrafın başındaki etiket parçası. */
    e: (metin: string, nitelik = '') => u.y(metin, `header="true" ${nitelik}`),
    f: (ad: string, nitelik = '') => u.y(`[${ad}]`, `fieldType="1" isList="false" fieldName="${ad}" ${nitelik}`, 'field'),
    son: () => u.y('\n'),
    belge: (ogeler: string, veri: string) => u.xml(ogeler, `<data>${veri}</data>`),
  }
}

const par = (icerik: string, nitelik = '') => `<paragraph ${nitelik}>${icerik}</paragraph>`

const grup = (ad: string, ek = 'RepeatingLabel="true"') => `GroupName="${ad}" ${ek}`

const kac = (metin: string) => metin.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// ── Tek alan ─────────────────────────────────────────────────────────────

test('şablon alanının adı yerine <data> içindeki değeri yazılır, uyarı kalkar', async ($, on) => {
  const { c, f, son, belge } = sablon()

  kur(on, belge(
    par(c('Dosya No: ') + f('dosyaNo') + son()) + par(f('mahkeme') + c(' Hâkimliğine\n')),
    '<dosyaNo>2026/42</dosyaNo><mahkeme><![CDATA[Çağrı & Şehir]]></mahkeme>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin).toBe('Dosya No: 2026/42\nÇağrı & Şehir Hâkimliğine')
  expect(notlar).not.toContain('DİKKAT')
  expect(notlar).not.toContain('şablon')
})

test('veri öğesinin adındaki rakam, ayraç ve boşluk kaçışlıdır; veri öğelerden sonra da gelebilir', async ($, on) => {
  const { f, son, belge } = sablon()
  const xml = belge(
    par(f('tarih1') + son()) + par(f('Ek 2') + son()) + par(f("a(b)/c,d'e0") + son()),
    '<tarihXb>03.04.2025</tarihXb><EkXoXc>İkinci ek</EkXoXc><aXkbXlXmcXndXpeXa>hepsi</aXkbXlXmcXndXpeXa>',
  )
  const [veri = ''] = /<data>.*<\/data>/.exec(xml) ?? []

  kur(on, xml.replace(veri, '').replace('</template>', `${veri}</template>`))

  expect((await oku($)).metin).toBe('03.04.2025\nİkinci ek\nhepsi')
})

test('verisi olmayan alanın yeri boş kalır, kaç tane olduğu söylenir; başka kaydın değeri ödünç alınmaz', async ($, on) => {
  const { c, f, son, belge } = sablon()

  kur(on, belge(
    par(c('Vergi No: ') + f('vergiNo') + c(' Ad: ') + f('Ad') + son()) + par(c('Boş: ') + f('bos') + son()),
    '<Davali><vergiNo>1234567890</vergiNo></Davali><ad>küçük harf</ad><bos/>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin).toBe('Vergi No:  Ad: \nBoş: ')
  // Verisi boş olan alan eksik değildir: UYAP'ta da boştur.
  expect(notlar).toContain('2 alanın değeri dosyada yok')
  expect(notlar).not.toContain('DİKKAT')
})

test('değerin satır sonları satır olur, içinde kalmış HTML etiketi metne çevrilir, "a<b" kalır', async ($, on) => {
  const { c, f, son, belge } = sablon()

  kur(on, belge(
    par(c('Adres: ') + f('adres') + son()) + par(f('html') + son()) + par(f('esitsizlik') + son()),
    `<adres>Birinci sokak\nİkinci mahalle</adres><html>${kac('<table><tr><td>Adı</td></tr><tr><td>Son<br/>satır</td></tr></table>')}</html>` +
      '<esitsizlik>a&lt;b</esitsizlik>',
  ))

  expect((await oku($)).metin.split('\n')).toEqual(['Adres: Birinci sokak', 'İkinci mahalle', 'Adı', 'Son', 'satır', 'a<b'])
})

test('koşullu alan, liste, satır sonu ve numara alanları UYAP kurucusu gibi çözülür', async ($, on) => {
  const { c, e, f, y, son, belge } = sablon()
  const kosul = (ad: string, metin: string) => y(metin, `fieldType="2" fieldName="${ad}"`, 'field')

  kur(on, belge(
    par(c('Liste: ') + f('liste', '').replace('isList="false"', 'isList="true"') + c(' Tek: ') + f('tek') + son()) +
      par(c('A ') + kosul('evet', 'KOŞUL') + c(' B\n')) +
      par(c('C ') + kosul('hayir', 'KOŞUL') + c(' D\n')) +
      par(e('Ad\t: ') + f('ad') + f('eol') + c('devam') + f('ceol') + c(' aynı satır\n')) +
      par(f('auto') + c('Madde ') + f('no') + son(), grup('Madde')) +
      par(f('durum') + c('son\n')),
    '<liste>bir|iki||üç</liste><tek>a|b</tek><evet>TRUE</evet><hayir>false</hayir><ad>Birinci</ad><ceol>false</ceol>' +
      '<Madde><no>x</no></Madde><Madde><no>y</no></Madde><durum>empty</durum>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual([
    'Liste: bir, iki, üç Tek: a|b', 'A KOŞUL B', 'C ', 'Ad\t: Birinci', '\t  devam aynı satır', '1- Madde x', '2- Madde y', 'son',
  ])
  expect(notlar).not.toContain('şablon')
})

// ── Yinelenen gruplar ────────────────────────────────────────────────────

test('fieldGroupName parçaları kayıt başına yinelenir: virgülle, etiketliyse alt alta', async ($, on) => {
  const { c, e, f, son, belge } = sablon()
  const kisi = 'fieldGroupName="Kisi"'

  kur(on, belge(
    par(c('Başla ') + c('Ad: ', kisi) + f('ad', kisi) + c(' son\n')) +
      par(e('Ad: ', kisi) + f('ad', kisi) + son()) +
      par(f('ad', 'fieldGroupName="Vekil"') + son()) +
      par(c('Etiket', 'fieldGroupName="Bos"') + c('.', 'fieldGroupName="Yok"') + son()),
    '<Kisi><ad>Birinci</ad></Kisi><Kisi><ad>İkinci</ad></Kisi><Vekil delimiter=" ve "><ad>A</ad></Vekil><Vekil><ad>B</ad></Vekil><Bos/>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual(['Başla Ad: Birinci, Ad: İkinci son', 'Ad: Birinci', 'Ad: İkinci', 'A ve B', 'Etiket'])
  expect(notlar).toContain('1 bölümü')
})

test('GroupName paragrafları kayıt başına birlikte yinelenir, kaydı olmayan grup gizlenir ve söylenir', async ($, on) => {
  const { c, e, f, p, son, belge } = sablon()
  const taraf = 'fieldGroupName="taraf"'

  kur(on, belge(
    p('TARAFLAR') +
      par(c('Adı: ', taraf) + f('ad', taraf) + son(), grup('Grp1')) +
      par(c('Rolü: ', taraf) + f('rol', taraf) + son(), grup('Grp1')) +
      par(c('Ek bölüm: ') + f('ek') + son(), grup('Ek')) +
      par(e('Üye') + e('\t: ') + f('ad') + son(), grup('Uye', 'RepeatingLabel="false"')),
    ['Davacı', 'Davalı', 'Davalı'].map((rol, i) => `<GrpXb><taraf><ad>Örnek ${i + 1}</ad><rol>${rol}</rol></taraf></GrpXb>`).join('') +
      '<Uye><ad>Bir</ad></Uye><Uye><ad>İki</ad></Uye>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual([
    'TARAFLAR',
    'Adı: Örnek 1', 'Rolü: Davacı', 'Adı: Örnek 2', 'Rolü: Davalı', 'Adı: Örnek 3', 'Rolü: Davalı',
    // Etiket yinelenmiyorsa yerini sekmesi tutar.
    'Üye\t: Bir', '\t İki',
  ])
  expect(notlar).toContain('1 bölümü')
  expect(notlar).not.toContain('alanın değeri')
})

test('alan önce kendi kaydında, sonra yukarı doğru aranır; iç kayıttaki değer dışarıdan görünmez', async ($, on) => {
  const { c, f, son, belge } = sablon()

  kur(on, belge(
    par(c('No ') + f('no') + c(': ') + f('ad', 'fieldGroupName="Taraf"') + c(' / ') + f('ortak') + son(), grup('Dosya')) +
      par(c('Dışarıda: ') + f('no') + son()),
    '<ortak>Kök</ortak><Dosya><no>1</no><Taraf><ad>A</ad></Taraf><Taraf><ad>B</ad></Taraf></Dosya><Dosya><no>2</no><ortak>Yerel</ortak></Dosya>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual(['No 1: A, B / Kök', 'No 2:  / Yerel', 'Dışarıda: '])
  expect(notlar).toContain('1 alanın değeri')
})

test('numaralı bir grup yinelenince liste sayımı sürer', async ($, on) => {
  const { f, p, son, belge } = sablon()
  const no = 'Numbered="true" NumberType="NUMBER_TYPE_NUMBER_DOT" ListId="1" ListLevel="1"'

  kur(on, belge(
    par(f('talep') + son(), `${grup('Talep')} ${no}`) + p('masrafların tahsiline', no),
    '<Talep><talep>davanın kabulüne</talep></Talep><Talep><talep>faize</talep></Talep>',
  ))

  expect((await oku($)).metin.split('\n')).toEqual(['1. davanın kabulüne', '2. faize', '3. masrafların tahsiline'])
})

// ── Tablolar ─────────────────────────────────────────────────────────────

const satir = (hucreler: string[], nitelik = '') =>
  `<row ${nitelik}>${hucreler.map(h => `<cell>${h}</cell>`).join('')}</row>`

test('rowName satırı kayıt başına yinelenir, başlık satırı bir kez; verisi olmayan tablo gizlenir', async ($, on) => {
  const { f, p, son, belge } = sablon()

  kur(on, belge(
    `<table tableName="Tablo1">${satir([p('Kalem'), p('Tutar')], 'rowType="headerRow"')}` +
      `${satir([par(f('kalem') + son()), par(f('tutar') + son())], 'rowType="dataRow" rowName="row1"')}</table>` +
      `<table tableName="Yok">${satir([p('Gizli'), p('tablo')], 'rowType="headerRow"')}` +
      `${satir([par(f('kalem') + son()), par(f('tutar') + son())], 'rowType="dataRow" rowName="row1"')}</table>` +
      p('Son'),
    '<TabloXb><rowXb><kalem>Kira</kalem><tutar>12.500,00</tutar></rowXb><rowXb><kalem>Aidat</kalem><tutar>900,00</tutar></rowXb></TabloXb>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual(['| Kalem | Tutar |', '| Kira | 12.500,00 |', '| Aidat | 900,00 |', 'Son'])
  expect(notlar).toContain('1 bölümü')
})

test('iç içe veri tablosu her üst kaydın kendi satırlarını taşır', async ($, on) => {
  const { f, son, belge } = sablon()
  // Havuz belge sırasıyla yazılır: önce dıştaki başlık, sonra iç tablonun parçaları.
  const baslik = par(f('baslik') + son())
  const ic = () =>
    `<table tableName="D">${satir([par(f('detay') + son()), par(f('baslik') + son())], 'rowType="dataRow" rowName="satir"')}</table>`
  kur(on, belge(
    `<table tableName="T">${satir([baslik + ic()], 'rowType="dataRow" rowName="kayit"')}</table>`,
    '<T><kayit><baslik>A</baslik><D><satir><detay>A1</detay></satir><satir><detay>A2</detay></satir></D></kayit>' +
      '<kayit><baslik>B</baslik><D><satir><detay>B1</detay></satir></D></kayit></T>',
  ))

  expect((await oku($)).metin.split('\n')).toEqual(['A', '| A1 | A |', '| A2 | A |', 'B', '| B1 | B |'])
})

// ── İmza, görsel, üst ve alt bilgi ───────────────────────────────────────

test('imza alanının tablosu paragrafından önce gelir; kurulamayan imza eksik sayılır', async ($, on) => {
  const { c, f, belge } = sablon()

  kur(on, belge(
    par(c('Önce ') + f('imza') + c('sonra\n')) + par(c('Düz ') + f('imza2') + c('gerisi\n')) + par(c('Boş ') + f('imza3') + c('son\n')),
    `<imza>${kac('<table><tr><td align="right">Ad Soyad\nUnvan</td><td>Kâtip</td></tr></table>')}</imza><imzaXc>düz yazı</imzaXc><imzaXd>.....</imzaXd>`,
  ))

  const { metin, notlar } = await oku($)

  expect(metin.split('\n')).toEqual(['| Ad Soyad<br>Unvan | Kâtip |', 'Önce sonra', 'Düz ', 'Boş son'])
  expect(notlar).toContain('1 alanın değeri')
})

test('görseller çizildikleri kadar sayılır: yinelenen gruptaki her kayıtta, veri resmi de', async ($, on) => {
  const { c, f, y, son, belge } = sablon()

  kur(on, belge(
    par(c('Resim') + y('¸', 'imageData="AAAA"', 'image') + son(), grup('G')) + par(f('imageLogo') + c('Logo\n')),
    '<G/><G/><imageLogo>AAAA</imageLogo>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin).toBe('Resim\nResim\nLogo')
  expect(notlar).toContain('3 görsel ya da barkod')
})

test('üst ve alt bilgideki alan da çözülür', async ($, on) => {
  const { c, f, p, son, belge } = sablon()

  kur(on, belge(
    `<header>${par(f('birim') + son())}</header><footer>${par(c('Evrak: ') + f('evrak') + son())}</footer>${p('Gövde')}`,
    '<birim>Ankara\n1. Daire</birim><evrak>77</evrak>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin).toBe('Ankara\n1. Daire\nGövde\nEvrak: 77')
  expect(notlar).toContain('Satır 1-2 üst bilgi')
  expect(notlar).toContain('Satır 4-4 alt bilgi')
})

// ── Metin kaybetmemek ────────────────────────────────────────────────────

for (const [ad, veri] of [['yoksa', ''], ['boşsa', '<data/>'], ['yalnız boşluksa', '<data>\n </data>']] as const) {
  test(`veri bölümü ${ad} havuzdaki metin gerçektir, dokunulmaz`, async ($, on) => {
    const { xml, y } = yazici()

    kur(on, xml(par(y('2026/42\n', 'fieldName="dosyaNo" fieldGroupName="Dosya"', 'field'), grup('Grp')), veri))

    const { metin, notlar } = await oku($)

    expect(metin).toBe('2026/42')
    expect(notlar).not.toContain('şablon')
  })
}

test('hiçbir öğenin göstermediği metin bir kez yazılır, yaprağı gizlenmiş olsa bile', async ($, on) => {
  const { c, f, son, ham, belge } = sablon()

  ham('BAŞTAKİ')

  const yinelenen = c('Ad: ')

  ham('(arada) ')

  const ad = f('ad') + son()
  const gizli = c('gizli\n')

  ham('SAHİPSİZ')
  kur(on, belge(par(yinelenen + ad, grup('Kisi')) + par(gizli, grup('Yok')), '<Kisi><ad>Bir</ad></Kisi><Kisi><ad>İki</ad></Kisi>'))

  expect((await oku($)).metin.split('\n')).toEqual(['BAŞTAKİ', 'Ad: (arada) Bir', 'Ad: İki', 'SAHİPSİZ'])
})

test('paragraf dışındaki ve paragraf içi tablodaki alan da çözülür ya da eksik sayılır', async ($, on) => {
  const { c, f, belge } = sablon()

  kur(on, belge(
    f('dosyaNo') + f('yok') + par(c('İç: ') + `<table><row><cell>${par(f('dosyaNo'))}</cell><cell>${par(f('yok'))}</cell></row></table>`),
    '<dosyaNo>2026/1</dosyaNo>',
  ))

  const { metin, notlar } = await oku($)

  expect(metin).toBe('2026/1\nİç: 2026/1')
  expect(notlar).toContain('2 alanın değeri')
})

test('son satır sonu havuzda eksik olan belge de çözülür', async ($, on) => {
  const { f, son, belge } = sablon()

  // UYAP bu belgeyi açar; bir fazlası taşma sayılmaz.
  kur(on, belge(par(f('ad') + son()) + par(son()), '<ad>Değer</ad>').replace('\n]]>', ']]>'))

  expect((await oku($)).metin).toBe('Değer\n')
})

for (const [ad, bozan, sebep] of [
  ['ofsetler örtüşüyorsa', (xml: string) => xml.replace('startOffset="4"', 'startOffset="2"'), 'yerleri tutarsız'],
  ['ofset havuzdan taşıyorsa', (xml: string) => xml.replace('startOffset="4"', 'startOffset="400"'), 'yerleri tutarsız'],
  ['ağaç okunamıyorsa', (xml: string) => xml.replace('</paragraph>', ''), 'öğe ağacı okunamadı'],
] as const) {
  test(`${ad} metin şablondaki hâliyle, uyarıyla verilir`, async ($, on) => {
    const { c, f, son, belge } = sablon()

    kur(on, bozan(belge(par(c('No: ') + f('no') + son()), '<no>1</no>')))

    const { metin, notlar } = await oku($)

    expect(metin).toBe('No: [no]\n')
    expect(notlar).toContain('DİKKAT: Belge UYAP şablon alanları taşıyor')
    expect(notlar).toContain(sebep)
  })
}

for (const [ad, alan, uyarilir] of [
  ['metni kendi adı olan alan için uyarılır', '[no]', true],
  ['metni gerçek olan alan için uyarılmaz', '2026/1', false],
] as const) {
  test(`4 MiB kesiğinde veri bölümü görünmez: ${ad}`, async ($, on) => {
    const { c, y, son, xml } = sablon()
    const tam = xml(par(c('No: ') + y(alan, 'fieldName="no"', 'field') + son()) + par(c('uzun\n')))

    kur(on, cikti(tam.slice(0, tam.lastIndexOf('<paragraph') + 20), { isStdoutTruncated: true }))

    const { metin, notlar } = await oku($)

    expect(metin).toContain(`No: ${alan}`)
    expect(notlar.includes('adı yazılı olabilir')).toBe(uyarilir)
  })
}

// ── Uydurma belgeye karşı sınırlar ───────────────────────────────────────

const etiketli = (n: number, ic: (i: number) => string) => Array.from({ length: n }, (_, i) => ic(i)).join('')

for (const [ad, kurucu] of [
  ['yüz bin kayıt', () => {
    const { c, f, son, belge } = sablon()

    return belge(par(c('Ad: ') + f('ad') + son(), grup('G')), '<G/>'.repeat(100_000))
  }],
  ['iç içe çarpılan gruplar', () => {
    const { f, son, belge } = sablon()

    return belge(
      `<table tableName="T">${satir([par(f('ad') + son(), grup('G'))], 'rowName="satir"')}</table>`,
      `<ad>x</ad>${'<G/>'.repeat(3_000)}<T>${`<satir>${'<G/>'.repeat(30)}</satir>`.repeat(3_000)}</T>`,
    )
  }],
  ['binlerce kez yinelenen uzun değer', () => {
    const { f, son, belge } = sablon()

    return belge(par(f('uzun') + son(), grup('G')), `<uzun>${'x'.repeat(1_000_000)}</uzun>${'<G/>'.repeat(20_000)}`)
  }],
  ['çıktı vermeyen yineleme', () => {
    const { c, belge } = sablon()

    return belge(par(etiketli(5_000, () => c('a', 'fieldGroupName="Yok"')), grup('G')), '<G/>'.repeat(20_000))
  }],
  ['satır sonlarından oluşan değer', () => {
    const { f, son, belge } = sablon()

    return belge(par(f('ad') + son()), `<ad>${'\n'.repeat(1_000_000)}</ad>`)
  }],
] as const) {
  test(`veri belgeyi sınırsız büyütemez, metin uyarıyla şablondan verilir: ${ad}`, async ($, on) => {
    kur(on, kurucu())

    const basla = performance.now()
    const { metin, notlar } = await oku($)

    expect(metin.length).toBeLessThan(100_000)
    expect(notlar).toContain('DİKKAT: Belge UYAP şablon alanları taşıyor ve çözülemedi')
    expect(performance.now() - basla).toBeLessThan(5_000)
  })
}

test('süre doğrusal kalır: bin kayıt, kapanmayan etiketler, sekme ve nitelik yığını', async ($, on) => {
  const { c, e, f, son, belge } = sablon()
  const nitelik = etiketli(20_000, i => `n${i}="1" `)

  kur(on, belge(
    par(e('\t'.repeat(1_000)) + e('Ad\t: ') + f('ad') + son(), `${grup('G', '')} ${nitelik}`) +
      par(f('acik') + son()) + par(f('bosluk') + son()) + par(c('Son\n')),
    etiketli(1_000, i => `<G><ad>Kişi ${i}</ad></G>`) + `<acik>${'&lt;p '.repeat(150_000)}</acik><bosluk>&gt;&lt;${' '.repeat(300_000)}</bosluk>`,
  ))

  const basla = performance.now()
  const { notlar } = await oku($)

  expect((await oku($, { offset: 1_000, limit: 1 })).metin).toContain('Kişi 999')
  expect(notlar).not.toContain('şablon')
  expect(performance.now() - basla).toBeLessThan(5_000)
})

test('aşırı derin veri yığını taşırmaz', async ($, on) => {
  const { f, son, belge } = sablon()

  kur(on, belge(par(f('ad') + son()), `${'<x>'.repeat(100_000)}<ad>derin</ad>${'</x>'.repeat(100_000)}<ad>Değer</ad>`))

  expect((await oku($)).metin).toBe('Değer')
})

// ── Panel ────────────────────────────────────────────────────────────────

test('panel değeri alanın biçimiyle çizer; yalnız eksik varsa uyarır', async ($, on) => {
  const { c, f, p, son, belge } = sablon()
  const govde = par(f('ad', 'bold="true"') + c(' geldi\n')) + p('Son')
  const xmller = [
    belge(govde, '<ad>Ayşe Örnek</ad>'),
    belge(govde + par(f('yok') + son()) + par(c('ek\n'), grup('Yok')), '<ad>Ayşe Örnek</ad>'),
  ]

  kur(on, argv => cikti(argv.includes('content.xml') ? (xmller.shift() ?? '') : 'content.xml\n'))
  on('ui.open', () => ({ value: { isPlaced: true } }))

  for (const eksik of [false, true]) {
    await $.command.run({ command: 'udf', args: UDF, ...CAGRI })

    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

    await ui.drawn()
    expect((await ui.find({ type: 'Text', text: /^Ayşe Örnek$/ }))?.props).toMatchObject({ bold: true })
    expect((await ui.find({ type: 'Text', text: /şablon/ }))?.text).toBe(
      eksik ? '1 şablon alanının verisi yok, yeri boş · 1 şablon bölümünün verisi yok, gösterilmiyor' : undefined,
    )
    await ui.unmount()
  }
})
