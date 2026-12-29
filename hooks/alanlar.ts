import { xmlAgaci } from './xml'
import type { XmlOgesi } from './xml'
import { GECEN, ogeleri, yapraklariSirala } from './yapi'

/** Alanları yerine konmuş belge: açılmış ağaç ve ona göre baştan yazılmış havuz. */
export type AlanCozumu = {
  kok: XmlOgesi
  havuz: string
  /** Verisi bulunmadığı için, UYAP'taki gibi, yeri boş kalan alan; her yinelemede ayrı sayılır. */
  bos: number
  /** Verisinde hiç kaydı olmadığı için, UYAP'taki gibi, gösterilmeyen parça, paragraf ya da satır grubu. */
  gizli: number
  /** Açılmış belgede çizilen görsel ve barkod sayısı. */
  gorsel: number
}

type Nitelikler = Partial<Record<string, string>>

/** Bir şablon öğesinin bir kez hesaplanan bilgisi; yinelenen bir öğe her kaydında yeniden okunmaz. */
type Bilgi = {
  n: Nitelikler
  /** Kopyaya geçen nitelikler: yalnız `yapiCoz`'un okudukları. Kopyalar aynı diziyi paylaşır. */
  gecen: [string, string][]
  cocuklar: XmlOgesi[]
  /** Satırları veriden gelen bir tablo. */
  veriTablosu: boolean
}

/** Alanın arandığı kayıt ve üstündekiler: alan önce kendi kaydında, sonra yukarı doğru aranır. */
type Kapsam = { kayit: XmlOgesi; ust?: Kapsam }

/**
 * Uydurma bir belge küçük bir veriyle çarpımsal büyüyebilir; gerçek belgeler bu
 * sınırların çok altındadır (150 sayfa kabaca 100 bin öğe). Aşan belge açılmaz,
 * metni şablondaki hâliyle ve uyarıyla verilir. İç içeliği `yapraklariSirala` sınırlar.
 */
const EN_COK_OGE = 200_000
const EN_COK_KARAKTER = 4_000_000
/** Çıktı üretmeyen (gizli, boş) yinelemeler de süre harcar; her uğrama sayılır. */
const EN_COK_ADIM = 2_000_000

const KACIS: Record<string, string> = { '(': 'Xk', ')': 'Xl', '/': 'Xm', ',': 'Xn', ' ': 'Xo', "'": 'Xp' }

/** UYAP'ın veri öğesi adı: rakamlar ve ( ) / , boşluk ' kaçışla yazılır (`Grp1` → `GrpXb`). */
export const adiKodla = (ad: string): string =>
  ad.replace(/[0-9()/, ']/g, harf => KACIS[harf] ?? `X${'abcdefghij'[Number(harf)]}`)

/** Kopyaya geçecek nitelikler: biçim, liste, stil adı ve sütun genişliği. */
const KOPYALANAN = new Set([...GECEN, 'resolver', 'columnSpans'])

/** Metin parçaları; ötekiler (görsel, barkod, iç içe tablo) olduğu gibi kopyalanır. */
const YAZI = new Set(['content', 'field', 'space', 'tab'])

/** Çocuksuz kalınca UYAP'ın hiç çizmediği öğeler. */
const BOSKEN_DUSEN = new Set(['paragraph', 'cell', 'row', 'table'])

const BAGLAYAN = ['fieldName', 'fieldGroupName', 'GroupName', 'rowName', 'tableName']

/** Biçimsiz bir metin parçasının ve paragrafın şablonu. */
const DUZ: XmlOgesi = { ad: 'content', nitelikler: [], cocuklar: [] }
const DUZ_PARAGRAF: XmlOgesi = { ad: 'paragraph', nitelikler: [], cocuklar: [] }

/** `eol` alanının değeri; veride bu değeri taşıyan başka bir alan da onun gibi davranır. */
const SATIR_SONU = '\n\t  '

/** İmza hücresinin `align`i; başka her değer ortalar. */
const IMZA_HIZASI = new Map([['left', '0'], ['right', '2'], ['justified', '3']])

// UYAP kimi niteliği JDOM'un getBooleanValue'suyla, kimini Boolean.valueOf ile okur.
const evetMi = (s: string | undefined) => /^\s*(?:true|on|yes|1)\s*$/i.test(s ?? '')
const dogruMu = (s: string | undefined) => /^true$/i.test(s ?? '')

const oznitelik = (oge: XmlOgesi, ad: string) => oge.nitelikler.find(([a]) => a === ad)?.[1]

/** Öğenin kendi metni: doğrudan içindeki düz metin ve CDATA, kırpılmadan. */
const kendiMetni = (oge: XmlOgesi) => oge.cocuklar.filter((c): c is string => typeof c === 'string').join('')

/** Başlık satırı bir kez, veri satırı `rowName`in her kaydı için yazılır. */
const veriSatiriMi = ({ rowType, rowName }: Nitelikler) =>
  rowName !== undefined && (rowType !== undefined ? rowType !== 'headerRow' : !rowName.startsWith('header'))

/**
 * Değerin içinde kalmış HTML etiketlerini satırlara çevirir. Yalnız tanıdık bir
 * etiket varsa: sıradan bir "a<b" metindir. Etiketler son `>`'ye kadar aranır;
 * kapanmayan her `<p` için değerin sonuna gidilseydi süre karesiyle büyürdü.
 */
function htmldenArindir(deger: string): string {
  const metin = deger.replace(/\r\n?/g, '\n')
  const son = metin.lastIndexOf('>') + 1
  const bas = metin.slice(0, son)

  if (!/<\s*(?:\/\s*)?(?:table|tbody|thead|tr|td|th|br|p|div|span|font|b|i|u|em|strong)\b[^>]*>/i.test(bas)) {
    return metin
  }

  return (
    bas
      .replace(/<\s*br\b[^>]*>/gi, '\n')
      .replace(/<\s*\/\s*(?:tr|p|div|table)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '') + metin.slice(son)
  )
    .split('\n')
    .map(satir => satir.trim())
    .filter(Boolean)
    .join('\n')
}

/** `<elements>` altında bu koşulu sağlayan bir öğe var mı; derinliği ne olursa olsun yığın taşmadan. */
function birOgeVarMi(kok: XmlOgesi, kosul: (oge: XmlOgesi) => boolean): boolean {
  const yigin = ogeleri(kok, 'elements')

  for (let oge = yigin.pop(); oge; oge = yigin.pop()) {
    if (kosul(oge)) return true

    for (const cocuk of ogeleri(oge)) yigin.push(cocuk)
  }

  return false
}

/** Belgenin şablonunda veriye bağlanan bir öğe var mı. */
export const alanVarMi = (kok: XmlOgesi) =>
  birOgeVarMi(kok, oge => oge.ad === 'field' || oge.nitelikler.some(([ad]) => BAGLAYAN.includes(ad)))

/**
 * Metni kendi adı olan bir alan var mı: veri bölümü görülemeyen belgede
 * alanların çözülmemiş olduğunun belirtisi. UYAP'ın sıradan belgelerinin çoğu da
 * alan etiketi taşır, ama metinleri gerçektir.
 */
export const adiylaDuranVarMi = (kok: XmlOgesi, havuz: string) =>
  birOgeVarMi(kok, oge => {
    const ad = oge.ad === 'field' ? oznitelik(oge, 'fieldName') : undefined
    const bas = Number(oznitelik(oge, 'startOffset'))
    const metin = ad && havuz.slice(bas, bas + Number(oznitelik(oge, 'length'))).trim()

    return !!metin && (metin === ad || metin === `[${ad}]`)
  })

/** Dolu bir `<data>` bölümü; yoksa havuzdaki metin zaten gerçektir. */
export const veriBolumu = (kok: XmlOgesi) => ogeleri(kok, 'data').find(d => ogeleri(d).length > 0)

/**
 * UYAP şablonundan üretilmiş belgede `field` parçalarının havuzdaki metni
 * alanın yalnız adıdır; değer `<data>` altında, adı `adiKodla` ile yazılmış
 * öğededir. `fieldGroupName` taşıyan komşu parçalar, `GroupName` taşıyan komşu
 * paragraflar ve `rowName` taşıyan tablo satırları kayıt başına yinelenir.
 *
 * Burada şablon, veriyle açılmış bir ağaca ve o ağacın sırasıyla yazılmış yeni
 * bir havuza çevrilir; gerisini her belgedeki gibi `yapiCoz` yapar. Kurallar
 * (etiketin yinelenmesi, numara, koşul, satır sonu alanları, imza tablosu)
 * UYAP Doküman Editörü 5.4.20'nin kurucusununkidir; başvuru, aynı yazarın MIT
 * lisanslı legaluga-udf-editor'ündeki `lib/udfFields.ts`.
 *
 * Ofsetlere güvenilemiyorsa ya da bir sınır aşılıyorsa hata atar; çağıran
 * belgeyi şablondaki hâliyle verir ve bunu söyler.
 */
export function alanlariCoz(kok: XmlOgesi, veri: XmlOgesi, havuz: string): AlanCozumu {
  const sablon = ogeleri(kok, 'elements')[0]
  const sirali = sablon && yapraklariSirala(sablon, havuz)

  if (!sirali) {
    throw new Error('öğelerin metindeki yerleri tutarsız')
  }

  const yerler = new Map(sirali.map(({ oge, bas, son }) => [oge, { bas, son }] as const))

  // Hiçbir öğenin göstermediği yazı atılmaz: kendinden önceki yaprağın ardından
  // bir kez yazılır, o yaprak hiç çizilmediyse belgenin sonuna.
  const sahipsiz = new Map<XmlOgesi, string>()

  sirali.forEach(({ oge, son }, i) => {
    const ara = havuz.slice(son, sirali[i + 1]?.bas ?? havuz.length)

    if (ara.trim() !== '') sahipsiz.set(oge, ara)
  })

  // ── Sayaçlar ve sınırlar ─────────────────────────────────────────────

  let uretilen = 0
  let karakter = 0
  let adim = 0
  let bos = 0
  let gizli = 0
  let gorsel = 0

  const adimla = (n = 1) => {
    adim += n
    if (adim > EN_COK_ADIM) throw new Error('verinin açılması çok uzun sürüyor')
  }

  // ── Şablon ve veri okuma ─────────────────────────────────────────────

  const bilgiler = new Map<XmlOgesi, Bilgi>()

  const bilgi = (oge: XmlOgesi): Bilgi => {
    let b = bilgiler.get(oge)

    if (!b) {
      const n: Nitelikler = Object.fromEntries(oge.nitelikler)
      const cocuklar = ogeleri(oge)

      b = {
        n,
        gecen: Object.entries(n).filter((c): c is [string, string] => KOPYALANAN.has(c[0])),
        cocuklar,
        veriTablosu: oge.ad === 'table' && cocuklar.some(c => c.ad === 'row' && veriSatiriMi(bilgi(c).n)),
      }
      bilgiler.set(oge, b)
    }

    return b
  }

  /** Yaprağın havuzdaki metni. Boşsa havuzda eksik olan son satır sonunu gösteriyordur. */
  const havuzdaki = (oge: XmlOgesi) => {
    const yer = yerler.get(oge)

    return (yer && havuz.slice(yer.bas, yer.son)) || '\n'
  }

  const kodlar = new Map<string, string>()
  const dizinler = new Map<XmlOgesi, Map<string, XmlOgesi[]>>()

  /** Kaydın bu adı taşıyan doğrudan çocukları. */
  const adlilar = ({ kayit }: Kapsam, ad: string): XmlOgesi[] => {
    let dizin = dizinler.get(kayit)

    if (!dizin) {
      dizin = new Map()

      for (const oge of ogeleri(kayit)) {
        const liste = dizin.get(oge.ad)

        if (liste) liste.push(oge)
        else dizin.set(oge.ad, [oge])
      }

      dizinler.set(kayit, dizin)
    }

    let kod = kodlar.get(ad)

    if (kod === undefined) {
      kod = adiKodla(ad)
      kodlar.set(ad, kod)
    }

    return dizin.get(kod) ?? []
  }

  const bul = (kapsam: Kapsam, ad: string): XmlOgesi | undefined => {
    for (let k: Kapsam | undefined = kapsam; k; k = k.ust) {
      const [ilk] = adlilar(k, ad)

      if (ilk) return ilk
    }

    return undefined
  }

  // Bir değer binlerce kayıtta anılabilir; metni ve arındırılmış hâli bir kez hesaplanır.
  const degerler = new Map<XmlOgesi, string>()
  const yazilar = new Map<XmlOgesi, string>()
  const listeler = new Map<XmlOgesi, string>()

  const bellekte = (bellek: Map<XmlOgesi, string>, oge: XmlOgesi, hesapla: () => string) => {
    let deger = bellek.get(oge)

    if (deger === undefined) {
      deger = hesapla()
      bellek.set(oge, deger)
    }

    return deger
  }

  const degeri = (oge: XmlOgesi) => bellekte(degerler, oge, () => kendiMetni(oge))
  const yazisi = (oge: XmlOgesi) => bellekte(yazilar, oge, () => htmldenArindir(degeri(oge)))
  /** `isList` alanının `a|b||c` değeri: "a, b, c". */
  const listesi = (oge: XmlOgesi) =>
    bellekte(listeler, oge, () => htmldenArindir(degeri(oge).split('|').filter(Boolean).join(', ')))

  // ── Çıktı ────────────────────────────────────────────────────────────

  /** Yeni ağacın yapraklarının metni; ofsetleri ağaç bitince, belge sırasıyla verilir. */
  const metinler = new Map<XmlOgesi, string>()

  const uret = (ad: string, nitelikler: [string, string][] = []): XmlOgesi => {
    if (++uretilen > EN_COK_OGE) throw new Error(`açılmış belge ${EN_COK_OGE} öğeyi aşıyor`)

    return { ad, nitelikler, cocuklar: [] }
  }

  const kopyala = (oge: XmlOgesi) => uret(oge.ad, bilgi(oge).gecen)

  const yaprak = (oge: XmlOgesi, metin: string) => {
    karakter += metin.length
    if (karakter > EN_COK_KARAKTER) throw new Error(`açılmış metin ${EN_COK_KARAKTER} karakteri aşıyor`)
    metinler.set(oge, metin)

    return oge
  }

  const dusenMi = (oge: XmlOgesi) => BOSKEN_DUSEN.has(oge.ad) && !oge.cocuklar.length

  /** Biten öğeyi üstüne bağlar; içi boş kalmış paragraf, hücre, satır ve tablo UYAP'taki gibi düşer. */
  const bagla = (cikis: XmlOgesi['cocuklar'], oge: XmlOgesi) => {
    if (!dusenMi(oge)) cikis.push(oge)
  }

  /** Öğenin, içindekilerle birlikte kopyası: yinelenmez, yalnız alanlarının değeri konur. */
  const derinKopya = (oge: XmlOgesi, kapsam: Kapsam): XmlOgesi | undefined => {
    adimla()

    if (yerler.has(oge)) {
      const kayit = oge.ad === 'field' ? bul(kapsam, bilgi(oge).n.fieldName ?? '') : undefined

      if (oge.ad === 'field' && !kayit) {
        bos++

        return undefined
      }

      if (oge.ad === 'image' || oge.ad === 'barcode') gorsel++

      return yaprak(kopyala(oge), kayit ? yazisi(kayit) : havuzdaki(oge))
    }

    const kopya = kopyala(oge)

    for (const cocuk of bilgi(oge).cocuklar) {
      const alt = derinKopya(cocuk, kapsam)

      if (alt) bagla(kopya.cocuklar, alt)
      sahipsiziYaz(cocuk, metin => kopya.cocuklar.push(yaprak(uret('content'), metin)))
    }

    return kopya
  }

  const sahipsiziYaz = (oge: XmlOgesi, yazar: (metin: string) => void) => {
    const metin = sahipsiz.get(oge)

    if (metin !== undefined) {
      sahipsiz.delete(oge)
      yazar(metin)
    }
  }

  // ── Paragraf ─────────────────────────────────────────────────────────

  /**
   * Resmî kurucunun paragraflar arasında taşıdığı durum, bıraktığı eski
   * değerlerle. Numaralar: `auto` parça (l) ve paragraf (m) grubunda, `autoa`
   * paragrafta (o), `autog` belgede (g), `autot` tabloda (t) sayılır.
   */
  const durum = {
    etiketYinelenir: false,
    grupta: false,
    grupTek: false,
    parcaGrubunda: false,
    parcaTek: false,
    numarali: false,
    girintiBekler: false,
    l: 1, m: 1, o: 1, g: 1, t: 1,
  }

  /** Yazılmış `header` parçaları ve bir kez bitmiş şablon paragrafları: etiket ikinci kayıtta yinelenmez. */
  const yazilanBasliklar = new Set<XmlOgesi>()
  const bitenler = new Set<XmlOgesi>()

  /** Şimdiki şablon paragrafı, parçaların gittiği çıktı paragrafı, onun gideceği yer; metni satır sonuyla mı bitti. */
  let simdiki = DUZ_PARAGRAF
  let satir = DUZ_PARAGRAF
  let satirCikisi: XmlOgesi['cocuklar'] = []
  let kapandi = false

  /** UYAP veri belgesinde her satır sonunu paragraf sonu sayar; yenisi şablonun niteliklerini sürdürür. */
  const yeniSatir = () => {
    bagla(satirCikisi, satir)
    satir = kopyala(simdiki)
    kapandi = false
  }

  const ekle = (oge: XmlOgesi | undefined, metin = '') => {
    if (kapandi) yeniSatir()
    kapandi = metin.endsWith('\n')
    if (oge) bagla(satir.cocuklar, oge)
  }

  /** Metni `ornek`in biçimiyle yazar; içindeki her satır sonunda yeni paragraf açılır. */
  const yaz = (ornek: XmlOgesi, metin: string) => {
    for (let bas = 0; bas < metin.length; ) {
      const lf = metin.indexOf('\n', bas)
      const son = lf < 0 ? metin.length : lf + 1
      const parca = metin.slice(bas, son)

      if (bas > 0) {
        bitenler.add(simdiki)
        yeniSatir()
      }

      ekle(yaprak(kopyala(ornek), parca), parca)
      bas = son
    }
  }

  const basliklar = new Map<XmlOgesi, { sekme: number; son: number } | null>()

  /**
   * Şimdiki paragrafın başındaki `header` parçaları: yinelenen kayıt ve `eol`
   * alanından sonraki satır onların sekmesi kadar girintilenir. `son`: bittikleri
   * yer. Paragraf etiketle başlamıyorsa null.
   */
  const basligi = () => {
    let baslik = basliklar.get(simdiki)

    if (baslik === undefined) {
      const { cocuklar } = bilgi(simdiki)
      const [ilk] = cocuklar
      const govde = cocuklar.find(c => bilgi(c).n.header !== 'true')
      const bas = ilk && yerler.get(ilk)?.bas
      const son = (govde && yerler.get(govde)?.bas) ?? 0
      const sutunlar = (bas === undefined ? '' : havuz.slice(bas, son)).split('\t')

      // Sondaki sekmeler sayılmaz.
      while (sutunlar.length > 1 && sutunlar.at(-1) === '') sutunlar.pop()

      baslik = ilk && bilgi(ilk).n.header === 'true' ? { sekme: sutunlar.length - 1, son } : null
      basliklar.set(simdiki, baslik)
    }

    return baslik
  }

  /** `tumu` değilse yalnız başlıktan sonra gelen bir parça girintilenir. */
  const girintile = (oge: XmlOgesi, satirSonu: boolean, tumu: boolean) => {
    const baslik = basligi()
    const sekme = baslik && (tumu || (yerler.get(oge)?.bas ?? 0) > baslik.son) ? baslik.sekme : 0
    const girinti = sekme ? '\t'.repeat(sekme) + (durum.girintiBekler ? ' ' : '  ') : ''

    yaz(oge, satirSonu ? `\n${girinti}` : girinti)
  }

  const harfli = (n: number) => `${String.fromCharCode(96 + n)}- `

  /** Kurucunun kendisinin saydığı alanlar; sayılmayacaksa undefined. */
  const numara = (ad: string): string | undefined => {
    const tekMi = durum.parcaGrubunda ? durum.parcaTek : durum.grupTek
    let yazim: string | undefined

    if (ad === 'autot') return `${durum.t++}- `

    if (ad === 'autog') {
      if ((durum.parcaGrubunda && !durum.parcaTek) || (durum.grupta && !durum.grupTek)) durum.numarali = true

      return `${durum.g++}- `
    }

    if (ad === 'auto') {
      if (!tekMi || (durum.parcaGrubunda && durum.grupta && !durum.grupTek)) {
        yazim = `${durum.parcaGrubunda ? durum.l++ : durum.m++}- `
      }
    } else if (ad === 'autoa') {
      if (!tekMi) yazim = harfli(durum.o++)
    } else {
      yazim = harfli(durum.parcaGrubunda ? durum.l++ : durum.m++)
    }

    if (yazim !== undefined && durum.parcaGrubunda) durum.numarali = true

    return yazim
  }

  const imzalar = new Map<XmlOgesi, (XmlOgesi | null | undefined)[]>()

  /**
   * İmza alanının değeri küçük bir tablodur: `<table>` çocuğu ya da `|` ile
   * ayrılmış XML metinleri. Kurucu onu kenarlıksız bir tablo olarak alanın
   * paragrafından önce koyar. false: kurucu tabloyu kuramaz.
   */
  const imzaTablosu = (kaynak: XmlOgesi | null | undefined): boolean => {
    if (!kaynak) return false

    const html = !ogeleri(kaynak, 'row').length
    const satirlar = ogeleri(kaynak, html ? 'tr' : 'row')
    const hucreler = satirlar.flatMap(s => ogeleri(s, html ? 'td' : 'cell'))
    const sutun = satirlar[0] ? ogeleri(satirlar[0], html ? 'td' : 'cell').length : 0

    adimla(kaynak.cocuklar.length + satirlar.length + hucreler.length)

    if (!sutun || hucreler.length !== satirlar.length * sutun) return false

    const genislik = oznitelik(kaynak, 'columnSpans')
    const tablo = uret('table', genislik === undefined ? [] : [['columnSpans', genislik]])

    for (let s = 0; s < satirlar.length; s++) {
      const yeni = uret('row')

      for (const kaynakHucre of hucreler.slice(s * sutun, (s + 1) * sutun)) {
        const hucre = uret('cell')
        const hiza = IMZA_HIZASI.get(oznitelik(kaynakHucre, 'align') ?? '') ?? '1'
        const bicim: [string, string][] = [['resolver', 'hvl-default'], ['Alignment', hiza]]

        for (const ad of ['bold', 'italic', 'underline']) {
          if (oznitelik(kaynakHucre, ad) === 'true') bicim.push([ad, 'true'])
        }

        for (const yazi of kendiMetni(kaynakHucre).split('\n').filter(Boolean)) {
          const paragraf = uret('paragraph', bicim)

          paragraf.cocuklar.push(yaprak(uret('content', bicim), `${yazi}\n`))
          hucre.cocuklar.push(paragraf)
        }

        bagla(yeni.cocuklar, hucre)
      }

      bagla(tablo.cocuklar, yeni)
    }

    bagla(satirCikisi, tablo)

    return true
  }

  /** Bir parçayı yazar. false: UYAP paragrafın (ya da grup kaydının) gerisini göstermez. */
  const parca = (oge: XmlOgesi, kapsam: Kapsam): boolean => {
    const { n, cocuklar } = bilgi(oge)

    adimla()

    if (!YAZI.has(oge.ad) || (!yerler.has(oge) && cocuklar.length)) {
      ekle(derinKopya(oge, kapsam))

      return true
    }

    if (!yerler.has(oge)) return true

    const baslik = dogruMu(n.header)
    const ad = oge.ad === 'field' ? n.fieldName : undefined
    const kosullu = oge.ad === 'field' && Number.parseInt(n.fieldType ?? '', 10) === 2

    if (durum.girintiBekler && !baslik) {
      girintile(oge, false, true)
      durum.girintiBekler = false
    }

    if (oge.ad === 'field' && ad === undefined) {
      bos++

      return false
    }

    const yinelenmis = !durum.etiketYinelenir && yazilanBasliklar.has(oge) && bitenler.has(simdiki)

    if (baslik) {
      const kayit = ad === undefined ? undefined : bul(kapsam, ad)

      if (ad !== undefined && !kayit) bos++
      if (kosullu && !(kayit && dogruMu(degeri(kayit)))) return false

      if (yinelenmis) {
        durum.girintiBekler = true
      } else {
        yaz(oge, ad === undefined || kosullu ? havuzdaki(oge) : kayit ? yazisi(kayit) : '')
        yazilanBasliklar.add(oge)
      }

      return true
    }

    if (ad === undefined) {
      yaz(oge, havuzdaki(oge))

      return true
    }

    if (/^auto(?:a|as|g|t)?$/.test(ad)) {
      const no = numara(ad)

      if (no === undefined) return true
      // Numara "true" değildir: koşullu işaretlenmiş bir numara alanı koşulu sağlamaz.
      if (kosullu) return false

      yaz(oge, no)

      return true
    }

    if (ad === 'eol') {
      girintile(oge, true, true)

      return true
    }

    const kayit = bul(kapsam, ad)

    if (!kayit) {
      if (!ad.startsWith('ceol')) bos++

      return true
    }

    const deger = degeri(kayit)

    if (ad.startsWith('ceol')) {
      if (deger === 'true') girintile(oge, true, false)

      return true
    }

    if (deger === SATIR_SONU) {
      girintile(oge, true, true)

      return true
    }

    if (kosullu) {
      if (!dogruMu(deger)) return false

      if (yinelenmis) {
        durum.girintiBekler = true
      } else {
        yaz(oge, havuzdaki(oge))
        yazilanBasliklar.add(oge)
      }

      return true
    }

    if (/^empty$/i.test(deger)) return true

    if (ad.startsWith('imza')) {
      // UYAP imzayı yalnız alanın kendi kaydında arar, üsttekilerde değil.
      const [kendi] = adlilar(kapsam, ad)

      if (!kendi) {
        bos++

        return true
      }

      let tablolar = imzalar.get(kendi)

      if (!tablolar) {
        tablolar =
          ogeleri(kendi).length ? [ogeleri(kendi, 'table')[0]]
          : deger.startsWith('.....') ? []
          : deger.split('|').filter(Boolean).map(xml => xmlAgaci(xml))
        imzalar.set(kendi, tablolar)
      }

      if (tablolar.every(imzaTablosu)) return true

      bos++

      return false
    }

    if (ad.startsWith('image')) {
      gorsel++

      return true
    }

    yaz(oge, dogruMu(n.isList) ? listesi(kayit) : yazisi(kayit))

    return true
  }

  const paragraf = (sablonu: XmlOgesi, cikis: XmlOgesi['cocuklar'], kapsam: Kapsam) => {
    const parcalar = bilgi(sablonu).cocuklar

    simdiki = sablonu
    satir = kopyala(sablonu)
    satirCikisi = cikis
    kapandi = false
    durum.o = 1

    const parcaVeArdi = (oge: XmlOgesi, k: Kapsam) => {
      const surer = parca(oge, k)

      sahipsiziYaz(oge, metin => yaz(DUZ, metin))

      return surer
    }

    for (let i = 0; i < parcalar.length; ) {
      const ilk = parcalar[i] ?? DUZ
      const grup = bilgi(ilk).n.fieldGroupName

      if (grup === undefined) {
        if (!parcaVeArdi(ilk, kapsam)) break
        i++
        continue
      }

      let son = i + 1

      while (son < parcalar.length && bilgi(parcalar[son] ?? DUZ).n.fieldGroupName === grup) son++

      const kayitlar = adlilar(kapsam, grup)
      const uyeler = parcalar.slice(i, son)
      const yalin = bilgi(ilk).n.fieldGroupLayout === 'plain'

      adimla(uyeler.length)
      durum.parcaGrubunda = true
      durum.parcaTek = kayitlar.length <= 1
      durum.numarali = false
      if (!kayitlar.length) gizli++

      kayitlar.forEach((kayit, sira) => {
        let sonuncu = ilk

        for (const uye of uyeler) {
          sonuncu = uye
          if (!parcaVeArdi(uye, { kayit, ust: kapsam })) break
        }

        if (sira === kayitlar.length - 1 || (!durum.numarali && yalin)) return

        // Kayıtlar virgülle, etiketli ya da numaralı iseler satır satır dizilir.
        if (durum.numarali || basligi()) {
          girintile(sonuncu, true, true)
          durum.numarali = false
        } else {
          yaz(DUZ, oznitelik(kayit, 'delimiter') ?? ', ')
        }
      })

      durum.parcaGrubunda = false
      i = son
    }

    bitenler.add(sablonu)
    bagla(cikis, satir)
  }

  // ── Kapsayıcılar ─────────────────────────────────────────────────────

  const dugum = (oge: XmlOgesi, cikis: XmlOgesi['cocuklar'], kapsam: Kapsam) => {
    const { n, cocuklar, veriTablosu } = bilgi(oge)

    adimla()

    if (oge.ad === 'paragraph') {
      paragraf(oge, cikis, kapsam)

      return
    }

    if (yerler.has(oge)) {
      const kopya = derinKopya(oge, kapsam)

      if (kopya) cikis.push(kopya)
      sahipsiziYaz(oge, metin => cikis.push(yaprak(uret('content'), metin)))

      return
    }

    const veriSatiri = oge.ad === 'row' && veriSatiriMi(n)
    const kaynak = veriSatiri ? n.rowName : veriTablosu ? n.tableName : undefined
    const kapsamlar = kaynak === undefined ? [kapsam] : adlilar(kapsam, kaynak).map(kayit => ({ kayit, ust: kapsam }))

    if (!kapsamlar.length) gizli++

    for (const k of kapsamlar) {
      const kopya = kopyala(oge)

      if (veriTablosu) durum.t = 1

      if (oge.ad === 'cell') {
        gruplar(cocuklar, kopya.cocuklar, k)
      } else {
        for (const cocuk of cocuklar) dugum(cocuk, kopya.cocuklar, k)
      }

      bagla(cikis, kopya)
    }
  }

  /** Aynı `GroupName`i taşıyan komşular her kayıt için bir kez, birlikte yazılır; kaydı yoksa hiç. */
  const gruplar = (liste: XmlOgesi[], cikis: XmlOgesi['cocuklar'], kapsam: Kapsam) => {
    for (let i = 0; i < liste.length; ) {
      const ilk = liste[i] ?? DUZ
      const { GroupName: grup, RepeatingLabel } = bilgi(ilk).n
      let son = i + 1

      if (grup === undefined) {
        dugum(ilk, cikis, kapsam)
      } else {
        while (son < liste.length && bilgi(liste[son] ?? DUZ).n.GroupName === grup) son++

        const kayitlar = adlilar(kapsam, grup)
        const uyeler = liste.slice(i, son)

        adimla(uyeler.length)
        durum.grupta = true
        durum.etiketYinelenir = evetMi(RepeatingLabel)
        durum.grupTek = kayitlar.length <= 1
        if (!kayitlar.length) gizli++

        for (const kayit of kayitlar) {
          for (const uye of uyeler) dugum(uye, cikis, { kayit, ust: kapsam })
        }

        durum.grupta = false
      }

      durum.m = 1
      durum.l = 1
      i = son
    }
  }

  // ── Belge ────────────────────────────────────────────────────────────

  const yeni: XmlOgesi = { ...sablon, cocuklar: [] }

  const paragrafEkle = (metin: string) => {
    if (metin.trim() !== '') {
      const p = uret('paragraph')

      p.cocuklar.push(yaprak(uret('content'), metin))
      yeni.cocuklar.push(p)
    }
  }

  paragrafEkle(havuz.slice(0, sirali[0]?.bas ?? havuz.length))
  gruplar(ogeleri(sablon), yeni.cocuklar, { kayit: veri })
  for (const metin of sahipsiz.values()) paragrafEkle(metin)

  const parcalar: string[] = []
  let uzunluk = 0

  const ofsetle = (oge: XmlOgesi) => {
    const metin = metinler.get(oge)

    if (metin === undefined) {
      for (const cocuk of oge.cocuklar) if (typeof cocuk !== 'string') ofsetle(cocuk)

      return
    }

    oge.nitelikler = [...oge.nitelikler, ['startOffset', String(uzunluk)], ['length', String(metin.length)]]
    parcalar.push(metin)
    uzunluk += metin.length
  }

  ofsetle(yeni)

  return {
    kok: { ...kok, cocuklar: kok.cocuklar.map(c => (c === sablon ? yeni : c)) },
    havuz: parcalar.join(''),
    bos,
    gizli,
    gorsel,
  }
}
