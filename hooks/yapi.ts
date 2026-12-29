import type { XmlOgesi } from './xml'

/** Aynı biçimle yazılmış bir metin parçası. */
export type Parca = {
  metin: string
  kalin?: true
  italik?: true
  altiCizili?: true
  ustuCizili?: true
}

/** Belgenin bir satırı. */
export type Satir = {
  parcalar: Parca[]
  hiza?: 'orta' | 'sag'
  /** Üst ya da alt bilgi: panelde soluk çizilir. */
  soluk?: true
}

/** Bir tablonun bir satırı; aynı tablonun satırları aynı `tablo` numarasını taşır. */
export type TabloSatiri = {
  tablo: number
  /** `en`: hücrenin satır genişliğindeki payı, yüzde. */
  hucreler: { en: number; bloklar: Blok[] }[]
}

export type Blok = Satir | TabloSatiri

export type Yapi = {
  ust: Blok[]
  govde: Blok[]
  alt: Blok[]
}

type Nitelikler = Record<string, string>

/** Bir yaprağın havuzdaki metni: kendisi ve ondan sonraki yaprağa kadar sahipsiz kalan. */
type YaprakMetni = { once: string; kendi: string; sonra: string }

/** İç içe tablo ve bilinmeyen kapsayıcılar için tavan; gerçek belgeler birkaç düzeydir. */
const DERINLIK = 64

/**
 * Çocuklara geçen nitelikler: yalnız biçimi ve listeyi belirleyenler. Hepsi
 * geçseydi uydurma bir belgede süre, nitelik ile öğe sayısının çarpımıyla büyürdü.
 */
export const GECEN = new Set([
  'bold', 'italic', 'underline', 'strike', 'strikethrough', 'Alignment',
  'Bulleted', 'BulletType', 'Numbered', 'NumberType', 'NumberSetted', 'StartNumber', 'ListId', 'ListLevel',
  ...Array.from({ length: 9 }, (_, i) => `SecListTypeLevel${i + 1}`),
])

/** Metin taşımayan, içindekileri dizen öğeler: `startOffset` taşısalar da yaprak sayılmazlar. */
const KAPSAYICI = new Set(['paragraph', 'table', 'row', 'cell', 'header', 'footer', 'page-break'])

const NUMARA_STILI =
  /^NUMBER_TYPE_(NUMBER|CHAR_SMALL|CHAR_BIG|ROMAN_SMALL|ROMAN_BIG)_(DOT|TRE|PARANTHESE|D_PARANTHESE)$/
const MADDE_STILI = /^BULLET_TYPE_(ELLIPSE|RECTANGLE|RECTANGLE_D|DIAMOND|ARROW|TRIANGLE)$/

/** Kendi biçimini söylemeyen bir listenin 1–6. düzeylerdeki işareti; daha derini altıncısını sürdürür. */
const DUZEY_NUMARASI = ['NUMBER_DOT', 'CHAR_SMALL_DOT', 'ROMAN_SMALL_DOT', 'NUMBER_D_PARANTHESE', 'CHAR_SMALL_D_PARANTHESE', 'ROMAN_SMALL_D_PARANTHESE']
const DUZEY_MADDESI = ['ELLIPSE', 'RECTANGLE', 'RECTANGLE_D', 'DIAMOND', 'ARROW', 'TRIANGLE']

const MADDE: Record<string, string> = {
  ELLIPSE: '●',
  RECTANGLE: '■',
  RECTANGLE_D: '□',
  DIAMOND: '◆',
  ARROW: '➤',
  TRIANGLE: '▶',
}

/** UYAP harfli listeyi Türk alfabesiyle sürdürür: a, b, c, ç, d … z, aa, bb. */
const KUCUK_HARFLER = 'abcçdefgğhıijklmnoöprsştuüvyz'
const BUYUK_HARFLER = 'ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ'

const ROMA: [number, string][] = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
  [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
]

function harfle(n: number, harfler: string): string {
  // On turdan sonrası gerçek bir liste değil; uydurma bir sayı metni şişirmesin.
  return n >= 1 && n <= harfler.length * 10
    ? (harfler[(n - 1) % harfler.length] ?? '').repeat(Math.ceil(n / harfler.length))
    : String(n)
}

function romaRakami(n: number): string {
  if (n < 1 || n > 3999) {
    return String(n)
  }

  let kalan = n
  let cikti = ''

  for (const [deger, harf] of ROMA) {
    while (kalan >= deger) {
      cikti += harf
      kalan -= deger
    }
  }

  return cikti
}

/** Listenin `n`. öğesinin işareti: `3.`, `ç)`, `(iv)`, `2-`. */
function numaraIsareti(stil: string, n: number): string {
  const [, tur = 'NUMBER', son = 'DOT'] = NUMARA_STILI.exec(stil) ?? []
  const sayi =
    tur === 'CHAR_SMALL' ? harfle(n, KUCUK_HARFLER)
    : tur === 'CHAR_BIG' ? harfle(n, BUYUK_HARFLER)
    : tur === 'ROMAN_SMALL' ? romaRakami(n)
    : tur === 'ROMAN_BIG' ? romaRakami(n).toUpperCase()
    : String(n)

  return son === 'D_PARANTHESE' ? `(${sayi})` : sayi + (son === 'PARANTHESE' ? ')' : son === 'TRE' ? '-' : '.')
}

/** Java'nın Integer.parseInt'i gibi: UYAP sayı olmayan değeri yok sayar. */
const tamsayi = (s: string | undefined): number | undefined =>
  s !== undefined && /^[+-]?\d{1,10}$/.test(s) ? Number(s) : undefined

const dogru = (s: string | undefined) => s === 'true' || s === '1'

/** `columnSpans="100,200"`: hücre genişlikleri. Biri bile sayı değilse yok sayılır. */
function genislikler(s: string | undefined): number[] | undefined {
  const liste = (s ?? '').split(',').map(Number)

  return s && liste.every(n => Number.isFinite(n) && n > 0) ? liste : undefined
}

export const ogeleri = (oge: XmlOgesi, ad?: string) =>
  oge.cocuklar.filter((c): c is XmlOgesi => typeof c !== 'string' && (ad === undefined || c.ad === ad))

const nitelikleri = (oge: XmlOgesi): Nitelikler => Object.fromEntries(oge.nitelikler)

const gecenleri = (oge: XmlOgesi): Nitelikler => Object.fromEntries(oge.nitelikler.filter(([ad]) => GECEN.has(ad)))

/** Öğenin havuzda gösterdiği aralık; metin yaprağı değilse undefined. */
function aralik(oge: XmlOgesi): { bas: number; son: number } | undefined {
  if (KAPSAYICI.has(oge.ad)) {
    return undefined
  }

  const n = nitelikleri(oge)
  const bas = tamsayi(n.startOffset)
  const uzunluk = tamsayi(n.length)

  // UYAP uzunluğu sıfır ya da eksi olan parçayı çizmez (kimi form şablonunun alt bilgisi).
  return bas === undefined || uzunluk === undefined || bas < 0 || uzunluk <= 0
    ? undefined
    : { bas, son: bas + uzunluk }
}

/** Metin yaprakları, belge sırasıyla. Ağaç tavandan derinse null. */
function yapraklari(ogeler: XmlOgesi[], derinlik = 0): XmlOgesi[] | null {
  if (derinlik > DERINLIK) {
    return null
  }

  const cikti: XmlOgesi[] = []

  for (const oge of ogeler) {
    if (aralik(oge)) {
      cikti.push(oge)
      continue
    }

    const alt = yapraklari(ogeleri(oge), derinlik + 1)

    if (!alt) {
      return null
    }

    for (const yaprak of alt) cikti.push(yaprak)
  }

  return cikti
}

/** `<elements>`in üç bölgesi; dosyadaki sırası ne olursa olsun üst bilgi, gövde, alt bilgi. */
const bolgeleri = (ogeler: XmlOgesi) => ({
  ust: ogeleri(ogeler, 'header'),
  govde: ogeleri(ogeler).filter(o => o.ad !== 'header' && o.ad !== 'footer'),
  alt: ogeleri(ogeler, 'footer'),
})

/** Bir metin yaprağı ve havuzda gösterdiği aralık. */
export type Yaprak = { oge: XmlOgesi; bas: number; son: number }

/**
 * `<elements>` altındaki bütün metin yaprakları, havuzdaki sırayla. Ofsetlere
 * güvenilemiyorsa null: ağaç fazla derin, bir yaprak havuzun dışına taşıyor,
 * ikisi örtüşüyor ya da bir bölgede öğe sırası havuz sırası değil.
 */
export function yapraklariSirala(ogeler: XmlOgesi, havuz: string): Yaprak[] | null {
  const { ust, govde, alt } = bolgeleri(ogeler)
  const sirali: Yaprak[] = []

  for (const bolge of [ust, govde, alt]) {
    const yapraklar = yapraklari(bolge)
    let onceki = 0

    if (!yapraklar) {
      return null
    }

    for (const oge of yapraklar) {
      const yer = aralik(oge)

      // UYAP, havuzda yalnız son satır sonu eksik olan belgeyi de açar: bir fazlası taşma değil.
      if (!yer || yer.bas < onceki || yer.son > havuz.length + 1) {
        return null
      }

      onceki = yer.son
      sirali.push({ oge, bas: yer.bas, son: Math.min(yer.son, havuz.length) })
    }
  }

  sirali.sort((a, b) => a.bas - b.bas)

  return sirali.some(({ son }, i) => (sirali[i + 1]?.bas ?? son) < son) ? null : sirali
}

/**
 * Belgenin `<elements>` ağacı: paragraflar, liste işaretleri, tablolar, üst ve
 * alt bilgi. UDF'nin metni tek bir havuzda durur, öğeler ona ofsetle bağlanır;
 * liste numaraları havuzda hiç yoktur, UYAP onları çizerken sayar.
 *
 * Metin kaybetmemek biçimden önce gelir. null döner (çağıran, havuzu olduğu
 * gibi verir) eğer: ağaç okunamıyorsa, ofsetler havuzun dışına taşıyor ya da
 * örtüşüyorsa, bir bölgede öğe sırası havuz sırası değilse, ya da bir yaprak
 * hiçbir satıra yazılmadıysa. Hiçbir öğenin göstermediği havuz metni atılmaz;
 * kendinden önceki yaprağın ardından yazılır.
 */
export function yapiCoz(kok: XmlOgesi | null, havuz: string, kesik: boolean): Yapi | null {
  const ogeler = kok ? ogeleri(kok, 'elements')[0] : undefined

  if (!kok || !ogeler) {
    return null
  }

  const sirali = yapraklariSirala(ogeler, havuz)

  if (!sirali) {
    return null
  }

  if (!sirali.length) {
    return havuz.trim() === '' ? { ust: [], govde: [], alt: [] } : null
  }

  const metinler = new Map<XmlOgesi, YaprakMetni>()

  for (const [i, { oge, bas, son }] of sirali.entries()) {
    const sonraki = sirali[i + 1]
    const kendi = havuz.slice(bas, son)
    const sonra = havuz.slice(son, sonraki?.bas ?? havuz.length)

    metinler.set(oge, {
      once: i === 0 ? havuz.slice(0, bas) : '',
      // Görsel, barkod ve kimi boşluk nesnesi metinde `¸` yer tutucusuyla durur.
      kendi: /^(?:image|barcode|space)$/.test(oge.ad) ? kendi.replace(/^¸/, '') : kendi,
      // Kesiğin ötesindeki nesneler görünmüyor; kalan her `¸` birinin yer tutucusu sayılır.
      sonra: kesik && !sonraki ? sonra.replace(/¸/g, '') : sonra,
    })
  }

  const stiller = new Map(
    ogeleri(kok, 'styles')
      .flatMap(s => ogeleri(s, 'style'))
      .map(s => [nitelikleri(s).name ?? '', gecenleri(s)] as const),
  )

  /** Üstünden devraldığı, adını andığı stilden gelen ve kendi nitelikleri; sonraki öncekini ezer. */
  const coz = (oge: XmlOgesi, ustu: Nitelikler): Nitelikler => ({
    ...ustu,
    ...stiller.get(nitelikleri(oge).resolver ?? ''),
    ...gecenleri(oge),
  })

  // Liste sayacı: her ListId'nin düzey başına son numarası. Üst düzeyde bir öğe alttakini sıfırlar.
  const sayaclar = new Map<string, number[]>()

  const say = (kimlik: string, duzey: number, atanan: number | undefined): number => {
    const sayac = sayaclar.get(kimlik) ?? []
    const n = atanan ?? (sayac[duzey] ?? 0) + 1

    sayaclar.set(kimlik, sayac)
    sayac.length = duzey + 1
    sayac[duzey] = n

    return n
  }

  /** Paragrafın UYAP'ta çizilen liste işareti, düzeyi kadar girintili; liste öğesi değilse ''. */
  const listeIsareti = (n: Nitelikler): string => {
    const kimlik = n.ListId ?? ''

    if (!dogru(n.Bulleted) && !dogru(n.Numbered)) {
      // ListId taşıyan işaretsiz bir paragraf o listenin sayımını baştan başlatır.
      if (kimlik) {
        say(kimlik, 0, undefined)
      }

      return ''
    }

    const duzey = Math.min(9, Math.max(1, tamsayi(n.ListLevel) ?? 1))
    const sira = Math.min(duzey, 6) - 1
    // SecListTypeLevelN düzeyin işaretini, madde mi numara mı olduğunu da, belirler.
    const ozel = n[`SecListTypeLevel${duzey}`] ?? ''
    const ozelMi = NUMARA_STILI.test(ozel) || MADDE_STILI.test(ozel)
    const maddeMi = ozelMi ? MADDE_STILI.test(ozel) : dogru(n.Bulleted)
    const ilk = (maddeMi ? n.BulletType : n.NumberType) ?? ''
    const stil =
      ozelMi ? ozel
      : duzey === 1 && (maddeMi ? MADDE_STILI : NUMARA_STILI).test(ilk) ? ilk
      : maddeMi ? `BULLET_TYPE_${DUZEY_MADDESI[sira]}`
      : `NUMBER_TYPE_${DUZEY_NUMARASI[sira]}`

    // NumberSetted, numarası elle verilmiş öğedir: bir eksiğini taşır. StartNumber'ı
    // UYAP tanımaz; başka yazıcılar listenin başını onunla söyler.
    const atanan = tamsayi(n.NumberSetted)
    const baslangic = tamsayi(n.StartNumber)
    const no = !kimlik
      ? 1
      : say(
          kimlik,
          duzey,
          atanan !== undefined && atanan >= 0 ? atanan + 1
          : !sayaclar.has(kimlik) && baslangic !== undefined && baslangic > 1 ? baslangic
          : undefined,
        )
    const isaret = maddeMi ? (MADDE[MADDE_STILI.exec(stil)?.[1] ?? ''] ?? '●') : numaraIsareti(stil, no)

    return `${'  '.repeat(duzey - 1)}${isaret} `
  }

  let yazilan = 0
  let tabloSayisi = 0

  /** Bir paragrafın satırları; içinde çizilecek yaprak yoksa UYAP gibi hiçbir şey. */
  const paragraf = (cocuklar: XmlOgesi[], n: Nitelikler): Satir[] => {
    const satirlar: Parca[][] = [[]]
    let var_ = false

    const ekle = (metin: string, bicim: Omit<Parca, 'metin'>) => {
      metin.split(/\r\n?|\n/).forEach((parca, i) => {
        if (i > 0) {
          satirlar.push([])
        }

        if (parca !== '') {
          satirlar.at(-1)?.push({ metin: parca, ...bicim })
        }
      })
    }

    const gez = (liste: XmlOgesi[], ustu: Nitelikler) => {
      for (const oge of liste) {
        const metin = metinler.get(oge)
        const kendi = coz(oge, ustu)

        if (!metin) {
          gez(ogeleri(oge), kendi)
          continue
        }

        var_ = true
        yazilan += 1
        ekle(metin.once, {})
        ekle(metin.kendi, {
          ...(dogru(kendi.bold) ? { kalin: true } : {}),
          ...(dogru(kendi.italic) ? { italik: true } : {}),
          ...(dogru(kendi.underline) ? { altiCizili: true } : {}),
          ...(dogru(kendi.strike) || dogru(kendi.strikethrough) ? { ustuCizili: true } : {}),
        })
        ekle(metin.sonra, {})
      }
    }

    gez(cocuklar, n)

    if (!var_) {
      return []
    }

    // Paragraf sonu, son parçanın içindeki satır sonudur; ayrı bir boş satır değil.
    if (satirlar.length > 1 && !satirlar.at(-1)?.length) {
      satirlar.pop()
    }

    const isaret = listeIsareti(n)

    if (isaret) {
      satirlar[0]?.unshift({ metin: isaret })
    }

    const hiza = n.Alignment === '1' ? 'orta' : n.Alignment === '2' ? 'sag' : undefined

    return satirlar.map(parcalar => ({ parcalar: birlestir(parcalar), ...(hiza ? { hiza } : {}) }))
  }

  const tablo = (oge: XmlOgesi, ustu: Nitelikler): Blok[] => {
    const no = ++tabloSayisi
    const n = coz(oge, ustu)
    const tabloEni = genislikler(nitelikleri(oge).columnSpans)

    /** Satır ya da hücre dışında kalan öğeler; UYAP oraya boş bir `<space>` koyabiliyor, o yazılmaz. */
    const disarida = (o: XmlOgesi, u: Nitelikler) =>
      bloklari([o], u).filter(b => 'hucreler' in b || satirMetni(b).trim() !== '')

    return ogeleri(oge).flatMap((satir): Blok[] => {
      if (satir.ad !== 'row') {
        return disarida(satir, n)
      }

      const hucreler = ogeleri(satir, 'cell')
      const satirNiteligi = coz(satir, n)
      const fazla = ogeleri(satir).filter(o => o.ad !== 'cell').flatMap(o => disarida(o, satirNiteligi))
      // UYAP satırı kendi genişlikleriyle, yoksa tablonunkiyle, o da uymuyorsa eşit böler.
      const en = [genislikler(nitelikleri(satir).columnSpans), tabloEni].find(l => l?.length === hucreler.length)
      const toplam = en?.reduce((a, b) => a + b, 0) ?? hucreler.length

      return hucreler.length
        ? [{
            tablo: no,
            hucreler: hucreler.map((h, i) => ({
              en: Math.max(1, Math.floor(((en?.[i] ?? 1) * 100) / toplam)),
              bloklar: bloklari(ogeleri(h), coz(h, satirNiteligi)),
            })),
          }, ...fazla]
        : fazla
    })
  }

  const bloklari = (liste: XmlOgesi[], ustu: Nitelikler): Blok[] => {
    const cikti: Blok[] = []
    let paragrafsiz: XmlOgesi[] = []

    // Paragrafa konmadan art arda duran yapraklar tek paragraf sayılır.
    const bosalt = () => {
      if (paragrafsiz.length) {
        for (const satir of paragraf(paragrafsiz, ustu)) cikti.push(satir)
        paragrafsiz = []
      }
    }

    for (const oge of liste) {
      if (metinler.has(oge)) {
        paragrafsiz.push(oge)
      } else if (ogeleri(oge).length) {
        bosalt()

        const alt =
          oge.ad === 'paragraph' ? paragraf(ogeleri(oge), coz(oge, ustu))
          : oge.ad === 'table' ? tablo(oge, ustu)
          : bloklari(ogeleri(oge), coz(oge, ustu))

        for (const blok of alt) cikti.push(blok)
      }
    }

    bosalt()

    return cikti
  }

  const taban = coz(ogeler, {})
  const bolgeler = bolgeleri(ogeler)
  // Gövde önce: üst ya da alt bilgideki bir liste gövdenin sayacını ilerletmesin.
  const govde = bloklari(bolgeler.govde, taban)
  const ust = bloklari(bolgeler.ust, taban)
  const alt = bloklari(bolgeler.alt, taban)

  return yazilan === metinler.size ? { ust, govde, alt } : null
}

/** Aynı biçimdeki komşu parçaları birleştirir: UYAP bir satırı kelime kelime de bölebiliyor. */
function birlestir(parcalar: Parca[]): Parca[] {
  const cikti: Parca[] = []

  for (const parca of parcalar) {
    const son = cikti.at(-1)

    if (
      son &&
      son.kalin === parca.kalin &&
      son.italik === parca.italik &&
      son.altiCizili === parca.altiCizili &&
      son.ustuCizili === parca.ustuCizili
    ) {
      son.metin += parca.metin
    } else {
      cikti.push({ ...parca })
    }
  }

  return cikti
}

/** Bir tablo satırı `| a | b |` diye tek satıra yazılırken en fazla bu kadar karakter tutar. */
const TABLO_SATIRI = 2_000

export const satirMetni = (satir: Satir) => satir.parcalar.map(p => p.metin).join('')

/** Bloğun içindeki bütün satırlar, tablo hücreleri sırayla açılarak. */
export const satirlari = (bloklar: Blok[]): Satir[] =>
  bloklar.flatMap(b => ('hucreler' in b ? b.hucreler.flatMap(h => satirlari(h.bloklar)) : [b]))

/**
 * Tablo satırının tek satırlık yazımı; `|` ve satır sonu Markdown tablosundaki
 * gibi kaçar. Tek hücreli, içinde tablo olan ya da uzun bir satır undefined:
 * UYAP şablonları sayfanın bütününü de bir hücreye koyar, o metin satır satır
 * okunmalı.
 */
function tekSatir(satir: TabloSatiri): string | undefined {
  if (satir.hucreler.length < 2 || satir.hucreler.some(h => h.bloklar.some(b => 'hucreler' in b))) {
    return undefined
  }

  const yazim = `| ${satir.hucreler
    .map(h =>
      satirlari(h.bloklar)
        .map(s => satirMetni(s).trim())
        .join('\n')
        .trim()
        .replace(/\|/g, '\\|')
        .replace(/\n/g, '<br>'),
    )
    .join(' | ')} |`

  return yazim.length <= TABLO_SATIRI ? yazim : undefined
}

/** Blokların modele giden metni, satır satır. `tablo`: içinde `| a | b |` yazımı var. */
export function metneDok(bloklar: Blok[]): { satirlar: string[]; tablo: boolean } {
  const satirlar: string[] = []
  let tablo = false

  for (const blok of bloklar) {
    if (!('hucreler' in blok)) {
      satirlar.push(satirMetni(blok))
      continue
    }

    const yazim = tekSatir(blok)

    if (yazim !== undefined) {
      satirlar.push(yazim)
      tablo = true
      continue
    }

    for (const hucre of blok.hucreler) {
      const ic = metneDok(hucre.bloklar)

      for (const satir of ic.satirlar) satirlar.push(satir)
      tablo ||= ic.tablo
    }
  }

  return { satirlar, tablo }
}
