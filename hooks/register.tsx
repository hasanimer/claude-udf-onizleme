import { atom, read, update } from 'claude-code'
import type {
  BuiltinToolResults,
  EngineInterface,
  ProcessRunResult,
  Register,
  ToolCallResult,
} from 'claude-code'
import { adiylaDuranVarMi, alanlariCoz, alanVarMi, veriBolumu } from './alanlar'
import { varliklariCoz, xmlAgaci } from './xml'
import type { XmlOgesi } from './xml'
import { metneDok, satirlari, satirMetni, yapiCoz } from './yapi'
import type { Blok, Parca, Satir, Yapi } from './yapi'

type OkunanDosya = BuiltinToolResults['Read']

/**
 * UYAP şablon alanı taşıyan belgede metinde olmayanlar. `adiyla`: alanlar
 * çözülemedi, metinde değerlerinin yerine adları duruyor; neden ve bunun kesin
 * olup olmadığı. Yoksa alanlar çözüldü: verisi bulunmayanların yeri `bos`,
 * kaydı bulunmayan şablon bölümleri `gizli`, ikisi de UYAP'taki gibi.
 */
type AlanDurumu = { adiyla: string; kesin: boolean } | { bos: number; gizli: number }

/** Bir UDF'den okunan belge. */
type Belge = Yapi & {
  alan?: AlanDurumu
  /** Gömülü görsel ve barkod sayısı: "2", kesilmiş bir belgede "en az 2"; yoksa boş. */
  gorsel: string
  /** Arşivin üye adlarını veren komut, onu açan araçla; dosya zip değil de düz XML ise yok. */
  listele?: readonly string[]
}

/**
 * Panelde çizilen bir öğe: bir satır ya da bir tablo satırı. Metin LF'ye
 * indirgenmiş, sekmeleri açılmış, denetim karakterleri ayıklanmış, 10.000
 * karakterden uzun satırları parçalanmıştır.
 */
type PanelOgesi = {
  /** Çizimde tuttuğu karakter ve düğüm; bölümler bunlara göre ayrılır. */
  karakter: number
  dugum: number
} & ({ satir: Satir } | { tablo: number; hucreler: { en: number; satirlar: Satir[] }[] })

/** /udf ile açılan belge, panelde çizileceği hâliyle. */
type AcikBelge = {
  /** Dosyanın mutlak yolu. */
  yol: string
  ogeler: PanelOgesi[]
  /** Bölümlerin `ogeler` içindeki başlangıç indeksleri. */
  bolumler: number[]
  /** Belgenin satır sayısı (parçalanmadan önce). */
  satir: number
  /** Başlığın altında yazılan, panelde görünmeyenler: imza, görsel, şablon alanı. */
  uyari: string
}

/** Bağlamın doluluğu, token olarak: allow_large'ın sınırı buna göre konur. */
type Baglam = { window: number; tokens: number }

/** Aynı model yanıtındaki allow_large okumalarının harcadığı karakterler. */
type Defter = { tokens: number; harcanan: number }

const PANE = 'udf'

const ACMA_SURESI = 15_000

/**
 * Read'in bir çağrıda döndüreceği en fazla karakter, satır numarası önekiyle
 * birlikte. Türkçede kabaca 2,5–3 karakter bir token eder; bu, gerçek Read'in
 * token sınırının altında kalır.
 */
const SAYFA = 60_000

/** Bir tokenın kabaca karakter karşılığı; SAYFA'nın da varsayımı. */
const KARAKTER_TOKEN = 2.5

/** Read'in modele giden her satırın başına koyduğu `    12\t` öneki. */
const ONEK = 8

/**
 * Motor bir çizimde en çok 100.000 karakter ya da 20.000 düğüm (tek biçimli
 * satır başına iki) çizer ve aşan ağacı hiç çizmez. Bölümler bu sınırların
 * altında tutulur.
 */
const BOLUM_KARAKTER = 90_000
const BOLUM_DUGUM = 18_000

/** Bundan çok biçim parçası olan satır panelde biçimsiz çizilir. */
const SATIR_PARCASI = 500

/** Panelde tek satırın en fazla uzunluğu; uzun satır bu boyda parçalanır. */
const PARCA = 10_000

/**
 * Adı .udf ile biten yol. Read hook'unun kaydı aynı ifadeyi, yazma hook'larınınki
 * `.udf` geçen her yolu satır içinde yazar: hook'lar yalnız bu yollarda çağrılır
 * ve `claude plugin validate` kapıyı özetinde gösterir.
 */
const UDF_YOLU = /\.udf$/i

/**
 * Oturum durumunda yalnız paneli yeniden çizdiren bir sayaç ve açık bölüm
 * durur. Durumu her eklenti okuyabilir; belgenin metni ve yolu oraya yazılmaz.
 */
const surum = atom({ plugin: 'udf-onizleme', key: 'surum' } as const, 0)

const bolum = atom({ plugin: 'udf-onizleme', key: 'bolum' } as const, 0)

const kisaAd = (yol: string) => yol.split(/[\\/]/).pop() || yol

const udfMu = (yol: unknown): yol is string => typeof yol === 'string' && UDF_YOLU.test(yol)

/**
 * Bir yazma aracı bu yola yazınca hangi adlı dosyaya yazar. Motor yolu JS
 * trim'iyle kırpıp normalleştirir: `x.udf `, `x.udf\n`, `x.udf/.` ve
 * `x.udf/a/..` aynı dosyaya iner. Windows adın sonundaki nokta ve boşluğu
 * atar; `x.udf::$DATA` de aynı dosyadır. Fazladan ret zararsız, eksik ret değil.
 */
function udfeYazar(yol: unknown): boolean {
  if (typeof yol !== 'string') {
    return false
  }

  const parcalar: string[] = []

  for (const parca of yol.trim().split(/[\\/]+/)) {
    if (parca === '..') {
      parcalar.pop()
    } else if (parca !== '' && parca !== '.') {
      parcalar.push(parca)
    }
  }

  return (parcalar.pop() ?? '').split(':').some(ad => UDF_YOLU.test(ad.replace(/[\s.]+$/, '')))
}

/**
 * macOS çekirdeğinin yerel bir dosyaya yönlendirdiği kök yazımlar (`/.vol`,
 * `/.file`, `/.nofollow`, `/.resolve`). Claude Code'un dosya arayüzü bunları ağ
 * konumu sayıp reddeder; gerçek yol çözülemez, bağ denetimi körleşir.
 */
function cekirdekYonlendirmesi(yol: string): boolean {
  const parcalar: string[] = []

  // `/tmp/../.vol/...` gibi bir yazım da köke iner; bölümler çözülerek bakılır.
  for (const parca of yol.split(/[\\/]+/)) {
    if (parca === '..') {
      parcalar.pop()
    } else if (parca !== '' && parca !== '.') {
      parcalar.push(parca)
    }
  }

  return /^[\\/]/.test(yol) && /^\.(?:vol|file|nofollow|resolve)$/i.test(parcalar[0] ?? '')
}

/** Kişinin kendi eliyle yazdığı sayılan komut kökenleri. */
const KISI_KOKENI = new Set(['composer', 'bridge', 'sdk', 'auto-continuation', 'slack-ping'])

const mesaj = (hata: unknown) => (hata instanceof Error ? hata.message : String(hata))

const SIFRELI = 'arşiv parola korumalı (şifreli); UDF şifresiz kaydedilmeli'

const UDF_YAZILMAZ =
  'UDF metin olarak yazılamaz ya da düzenlenemez: dosya bir zip arşivi (çoğu zaman ' +
  'e-imza paketiyle birlikte) ya da UYAP XML\'i; düz metinle üzerine yazılırsa belge ' +
  'bozulur. Yeni bir UDF için UDF üreten bir araç kullanılmalı.'

/** Arşivdeki imza üyesi: UYAP `sign.sgn` yazar; başka imzalayıcılar p7s/p7m. */
const IMZA_UYESI = /(?:^|\/)[^/]*\.(?:sgn|p7s|p7m)$/i

/**
 * Metin havuzunu taşıyan `<content>` açılış etiketinin bittiği yer ve
 * kendiliğinden kapanıp kapanmadığı. Metin parçaları da `<content>` adını taşır
 * ama `startOffset`leriyle havuzu gösterirler; kimi yazıcı öğe listesini
 * havuzdan önce koyar, o yüzden onlar atlanır.
 *
 * Düzenli ifadeyle aranmaz: `>` hiç gelmeyen her `<content ` konumunda belgenin
 * sonuna gidip geri izler, uydurma bir belgede süre boyutun karesiyle büyürdü.
 */
function icerikAcilisi(xml: string): { son: number; bos: boolean } | null {
  let i = xml.indexOf('<content')

  while (i >= 0) {
    const c = xml[i + 8] ?? ''

    if (c === '>') return { son: i + 9, bos: false }
    if (c === '/' && xml[i + 9] === '>') return { son: i + 10, bos: true }

    let ileri = i + 8

    if (/\s/.test(c)) {
      const kapa = xml.indexOf('>', i + 9)

      // Bu etiket kapanmıyorsa ötesinde kapanan bir `<content` da yoktur.
      if (kapa < 0) return null
      if (!/\sstartOffset\s*=/.test(xml.slice(i + 8, kapa))) return { son: kapa + 1, bos: xml[kapa - 1] === '/' }

      ileri = kapa
    }

    i = xml.indexOf('<content', ileri)
  }

  return null
}

/**
 * `<content>` öğesinin metni: CDATA bölümleri olduğu gibi, aradaki düz metin
 * varlıkları çözülerek, belge sırasıyla birleşir. Metinde `]]>` geçince
 * yazıcılar CDATA'yı böler (`]]]]><![CDATA[>`); birleştirme onu geri kurar.
 *
 * null: öğe yok. `kapandi` false: öğe kapanmadan çıktı bitti (kesik ya da bozuk).
 * `bitis`: öğenin kapandığı yerin sonu.
 */
function icerikMetni(xml: string): { metin: string; kapandi: boolean; bitis: number } | null {
  const acilis = icerikAcilisi(xml)

  if (!acilis) {
    return null
  }

  if (acilis.bos) {
    return { metin: '', kapandi: true, bitis: acilis.son }
  }

  let metin = ''
  let i = acilis.son

  while (i < xml.length) {
    if (xml.startsWith('<![CDATA[', i)) {
      const son = xml.indexOf(']]>', i + 9)

      if (son < 0) {
        return { metin, kapandi: false, bitis: i }
      }

      metin += xml.slice(i + 9, son)
      i = son + 3
    } else if (xml.startsWith('<!--', i)) {
      const son = xml.indexOf('-->', i + 4)

      if (son < 0) {
        return { metin, kapandi: false, bitis: i }
      }

      i = son + 3
    } else if (/^<\/content\s*>/.test(xml.slice(i, i + 32))) {
      return { metin, kapandi: true, bitis: xml.indexOf('>', i) + 1 }
    } else if (xml[i] === '<') {
      // İçeride beklenmeyen bir etiket: etiketin kendisi atlanır, metni kalır.
      const son = xml.indexOf('>', i + 1)

      if (son < 0) {
        return { metin, kapandi: false, bitis: i }
      }

      i = son + 1
    } else {
      const son = xml.indexOf('<', i)

      metin += varliklariCoz(son < 0 ? xml.slice(i) : xml.slice(i, son))

      if (son < 0) {
        return { metin, kapandi: false, bitis: i }
      }

      i = son
    }
  }

  return { metin, kapandi: false, bitis: i }
}

/**
 * content.xml'in öğe listesinden sonrası. Metin gövdesindeki etikete benzer bir
 * yazı nesne sanılmasın: arama `<elements>`ten, o yoksa içerik öğesinin bittiği
 * yerden başlar.
 */
function ogeListesi(xml: string, icerikSonu: number): string {
  const sonra = xml.indexOf('<elements', icerikSonu)
  const liste = sonra >= 0 ? sonra : xml.indexOf('<elements')

  return xml.slice(liste >= 0 ? liste : icerikSonu)
}

/**
 * Yapısı çözülemeyen belgenin metni (bkz. `yapiCoz`): havuz olduğu gibi, yalnız
 * yer tutucuları silinmiş.
 *
 * UDF her gömülü görsel ve barkod için metne tek bir U+00B8 (`¸`) yer tutucu
 * koyar; nesne `<elements>` altında o ofseti gösterir. Boşluk (`space`)
 * nesnelerinin çoğu ise metindeki gerçek bir boşluğu gösterir. Bu yüzden yalnız
 * bir nesnenin ofsetinde duran ve gerçekten `¸` olan karakter silinir; metnin
 * kendi `¸`'si (başka dillerdeki çengel) korunur. Ofsetler UTF-16 birimidir.
 *
 * `kesik`: content.xml 4 MiB'de kesildi, öğe listesi yarım. Öğeler belge
 * sırasıyla yazılır; görünen son öğenin bittiği yerden sonraki her `¸`,
 * kesiğin ötesinde kalan bir nesnenin yer tutucusu sayılır.
 */
function yerTutuculariSil(metin: string, ogeler: string, kesik: boolean): string {
  const konumlar: number[] = []
  let bitis = 0

  for (const [, ad, nitelikler = ''] of ogeler.matchAll(/<(\w+)\b([^>]*)/g)) {
    const ofset = /\bstartOffset\s*=\s*["'](\d+)["']/.exec(nitelikler)

    if (!ofset) {
      continue
    }

    const k = Number(ofset[1])
    const uzunluk = /\blength\s*=\s*["'](\d+)["']/.exec(nitelikler)

    bitis = Math.max(bitis, k + Number(uzunluk?.[1] ?? 1))

    if ((ad === 'image' || ad === 'barcode' || ad === 'space') && metin[k] === '¸') {
      konumlar.push(k)
    }
  }

  if (kesik) {
    for (let k = bitis; k < metin.length; k++) {
      if (metin[k] === '¸') {
        konumlar.push(k)
      }
    }
  }

  if (!konumlar.length) {
    return metin
  }

  konumlar.sort((a, b) => a - b)

  let cikti = ''
  let bas = 0

  for (const k of konumlar) {
    if (k < bas) continue
    cikti += metin.slice(bas, k)
    bas = k + 1
  }

  return cikti + metin.slice(bas)
}

/** Dava dökümünde yazılan en derin düzey. */
const DAVA_DERINLIK = 64

/**
 * UYAP'ın dava bilgisi dökümü `.udf` uzantısıyla da kaydedilebiliyor: zip değil,
 * kökü `<dava>` olan düz XML; metin CDATA'da değil, öğelerin içinde. Ağaç
 * girintiyle yazılır: dolu öğe `ad: değer`, nitelikleri ayraç içinde; içi boş
 * dallar atlanır. Girinti, aynı adlı alanın (ör. iki tarafın `ad`'ı) hangi
 * bölüme ait olduğunu gösterir. null: kök `<dava>` değil.
 */
function davaMetni(xml: string): string | null {
  const kok = xmlAgaci(xml)

  if (kok?.ad !== 'dava') {
    return null
  }

  const satirlar: string[] = []

  const yaz = (oge: XmlOgesi, girinti: string) => {
    // Gerçek dökümler yedi düzey; derinlik tavanı yığını ve girintiyle
    // karesel büyüyen çıktıyı uydurma bir belgeye karşı sınırlar.
    if (girinti.length > 2 * DAVA_DERINLIK) {
      throw new Error(`UYAP dava dökümü ${DAVA_DERINLIK} düzeyden derin`)
    }

    const deger = oge.cocuklar
      .filter((c): c is string => typeof c === 'string')
      .join('')
      .replace(/\s+/g, ' ')
      .trim()
    const nitelik = oge.nitelikler
      .filter(([, v]) => v.trim() !== '')
      .map(([a, v]) => `${a}=${v.trim()}`)
      .join(', ')
    const once = satirlar.length

    satirlar.push(`${girinti}${oge.ad}${nitelik ? ` (${nitelik})` : ''}${deger ? `: ${deger}` : ''}`)

    for (const cocuk of oge.cocuklar) {
      if (typeof cocuk !== 'string') {
        yaz(cocuk, `${girinti}  `)
      }
    }

    // Kendisi de altı da boş olan öğe yazılmaz.
    if (!deger && !nitelik && satirlar.length === once + 1) {
      satirlar.pop()
    }
  }

  yaz(kok, '')

  return satirlar.join('\n')
}

/** Zip olmayan bir `.udf`'nin gerçekte ne olduğunu ilk baytlarından söyler. */
async function asilTuru($: EngineInterface, yol: string): Promise<string> {
  // Olayın sonucu `string | FsBytes`: araya giren bir hook bayt yerine metin
  // döndürebilir; o zaman tür söylenmez, ret yine olur.
  const ham: unknown = await $.fs.read(yol, { as: 'bytes' }).catch(() => undefined)
  const base64 =
    typeof ham === 'object' && ham !== null && 'base64' in ham ? (ham as { base64: unknown }).base64 : undefined

  if (typeof base64 !== 'string') {
    return ''
  }

  let bas: string

  try {
    bas = atob(base64.slice(0, 16))
  } catch {
    return ''
  }

  if (bas.startsWith('\x89PNG')) return 'dosya aslında bir PNG görseli'
  if (bas.startsWith('\xff\xd8\xff')) return 'dosya aslında bir JPEG görseli'
  if (bas.startsWith('Rar!')) return 'dosya aslında bir RAR arşivi'
  if (bas.startsWith('%PDF')) return 'dosya aslında bir PDF'

  return ''
}

/** Sıkıştırılmadan, düz XML olarak kaydedilmiş bir `.udf`'nin metni. */
async function duzXml($: EngineInterface, yol: string): Promise<string | undefined> {
  const duz = await $.fs.read(yol).catch(() => undefined)

  return typeof duz === 'string' && duz.trimStart().startsWith('<') ? duz : undefined
}

/** `~` açılır, göreli yol oturum dizinine bağlanır: argv'ye hep mutlak yol gider. */
async function mutlakYol($: EngineInterface, ham: string): Promise<string> {
  let yol = ham

  if (yol === '~' || yol.startsWith('~/') || yol.startsWith('~\\')) {
    const ev = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))

    if (!ev) {
      throw new Error('~ açılamadı: HOME tanımlı değil')
    }

    yol = ev.replace(/[\\/]+$/, '') + yol.slice(1)
  }

  // Windows'ta (oturum dizini sürücü harfli) Git Bash yazımı `/c/Users/...`:
  // çekirdek Read bunu `C:\Users\...` diye açar, $.fs ise oturumun sürücüsüne
  // bağlayıp `C:\c\Users\...` yapardı. İzin, zincir ve arşiv aynı dosyaya insin.
  if (/^\/[A-Za-z]\//.test(yol) && /^[A-Za-z]:/.test(await $.session.cwd().catch(() => ''))) {
    return `${yol.charAt(1).toUpperCase()}:${yol.slice(2).replace(/\//g, '\\')}`
  }

  if (yol.startsWith('/') || yol.startsWith('\\\\') || /^[A-Za-z]:[\\/]/.test(yol)) {
    return yol
  }

  const cwd = await $.session.cwd()

  return `${cwd.replace(/[\\/]+$/, '')}/${yol.replace(/^\.[\\/]/, '')}`
}

/**
 * Arşivden content.xml'i çıkarır. Modül ortamında DecompressionStream yok, bu
 * yüzden açma işi alt sürece verilir: `unzip -p` tek üyeyi stdout'a yazar,
 * unzip başlatılamazsa aynı işi bsdtar (macOS, Windows) yapar. argv vektörü
 * kabuğa uğramadığı için dosya adındaki boşluk ya da Türkçe karakter sorun
 * çıkarmaz.
 *
 * Windows'ta sıra terstir. Oradaki unzip Git'inkidir ve aldığı yolu kabuk gibi
 * yeniden çözer: ters bölüyü kaçış, köşeli ayracı joker, kesme işaretini tırnak
 * sayıp dosyayı bulamaz ya da başkasını açar. Sistemin kendi tar'ı yolu olduğu
 * gibi alır; yalnız kod sayfasında olmayan (emoji, Arapça) adları açamaz.
 */
async function contentXml(
  $: EngineInterface,
  yol: string,
): Promise<{ xml: string; kesik: boolean; listele?: readonly string[] }> {
  // unzip arşiv adını joker kalıp sayar: `dava[12].udf` yoksa `dava1.udf`'yi
  // sessizce açar. Dosya varsa önce birebir adı dener, o yüzden varlık önce
  // denetlenir. exists yalnız ağ konumunda reddeder; o karar unzip'e kalır.
  const varMi = await $.fs.exists(yol).catch(() => undefined)

  if (varMi === false) {
    throw new Error('dosya bulunamadı')
  }

  if (varMi) {
    const durum = await $.fs.stat(yol).catch(() => undefined)

    if (durum && durum.kind !== 'file') {
      throw new Error('bir dosya değil')
    }
  }

  const windows = /^(?:[A-Za-z]:|\\\\)/.test(yol)
  let sistemTari: ProcessRunResult | undefined

  if (windows) {
    // Tam yolla: PATH'teki tar Git'in GNU tar'ı olabilir, o zip okumaz.
    const tarYolu = `${(await $.env.get('SystemRoot').catch(() => undefined)) ?? 'C:\\Windows'}\\System32\\tar.exe`

    try {
      sistemTari = await $.process.run([tarYolu, '--passphrase', '-', '-xOf', yol, 'content.xml'], {
        timeoutMs: ACMA_SURESI,
      })
    } catch (hata) {
      if (/still running/i.test(mesaj(hata))) {
        throw new Error(`arşiv ${ACMA_SURESI / 1000} saniyede açılamadı`)
      }
    }

    if (sistemTari?.exitCode === 0) {
      return { xml: sistemTari.stdout, kesik: sistemTari.isStdoutTruncated, listele: [tarYolu, '-tf', yol] }
    }
  }

  const unzipYolu = windows ? yol.replace(/\\/g, '/') : yol
  let cikti

  // Şifreli bir üyede unzip de bsdtar da parolayı oturumun terminalinden
  // (/dev/tty) okur; alt süreç o terminali miras alır, istem arayüzün üstüne
  // yazılır ve süre dolana kadar klavye beklenir. Sabit bir parola istemi
  // kapatır: unzip boş parolayı dener ve 82 ile çıkar, bsdtar "-" ile reddeder.
  try {
    if (windows && /[[\]{}*?'"]/.test(yol)) {
      throw new Error('dosya adındaki ayraç ya da tırnak unzip ile açılamaz')
    }

    cikti = await $.process.run(['unzip', '-P', '', '-p', unzipYolu, 'content.xml'], {
      timeoutMs: ACMA_SURESI,
    })
  } catch (hata) {
    if (/still running/i.test(mesaj(hata))) {
      throw new Error(`arşiv ${ACMA_SURESI / 1000} saniyede açılamadı`)
    }

    // unzip yok. macOS ve Windows'un bsdtar'ı zip okur; Linux'un GNU tar'ı okumaz.
    const tar =
      sistemTari ??
      (await $.process
        .run(['tar', '--passphrase', '-', '-xOf', yol, 'content.xml'], { timeoutMs: ACMA_SURESI })
        .catch(() => undefined))

    if (tar && tar.exitCode === 0) {
      return { xml: tar.stdout, kesik: tar.isStdoutTruncated, listele: ['tar', '-tf', yol] }
    }

    // Yalnız libarchive'in şifreye özgü iletisi. --passphrase'i tanımayan bir tar
    // (GNU tar, BusyBox, eski bsdtar) da iletisinde seçeneğin adını yazar; onu
    // şifre saymak düz XML'i ve unzip'in yokluğunu gizlerdi.
    if (tar && /Incorrect passphrase|Passphrase required/i.test(tar.stderr)) {
      throw new Error(SIFRELI)
    }

    const duz = await duzXml($, yol)

    if (duz !== undefined) {
      return { xml: duz, kesik: false }
    }

    // bsdtar çalıştı ama açamadı: sebep ortam değil, dosya.
    if (tar && /Not found in archive/i.test(tar.stderr)) {
      throw new Error('arşivde content.xml yok')
    }

    const tur = tar ? await asilTuru($, yol) : ''

    if (tur) {
      throw new Error(`geçerli bir zip arşivi değil (${tur})`)
    }

    throw new Error(
      `unzip çalıştırılamadı (${mesaj(hata)}); sistemde unzip ya da zip okuyabilen bir tar (bsdtar) bulunmalı`,
    )
  }

  // 1 uyarıdır (ör. arşivin başında fazladan bayt); üye yine de çıkar.
  if (cikti.exitCode === 0 || (cikti.exitCode === 1 && cikti.stdout !== '')) {
    return { xml: cikti.stdout, kesik: cikti.isStdoutTruncated, listele: ['unzip', '-Z1', unzipYolu] }
  }

  if (cikti.exitCode === 11) {
    throw new Error('arşivde content.xml yok')
  }

  if (cikti.exitCode === 82) {
    throw new Error(SIFRELI)
  }

  if (cikti.exitCode === 9) {
    // unzip -p burada stdout'a da stderr'e de bir şey yazmaz.
    const duz = await duzXml($, yol)

    if (duz !== undefined) {
      return { xml: duz, kesik: false }
    }

    const tur = await asilTuru($, yol)

    throw new Error(
      `geçerli bir zip arşivi değil (${tur || 'UDF bozuk ya da başka bir biçimde kaydedilmiş'})`,
    )
  }

  throw new Error(cikti.stderr.trim().split('\n')[0] || `unzip ${cikti.exitCode} ile çıktı`)
}

/**
 * Arşivde imza paketi var mı. Yalnız üye adlarına bakılır: paket açılmaz, imza
 * doğrulanmaz. Liste alınamazsa undefined.
 */
async function imzaliMi($: EngineInterface, listele: readonly string[] | undefined): Promise<boolean | undefined> {
  if (!listele) {
    return false
  }

  const liste = await $.process.run(listele, { timeoutMs: ACMA_SURESI }).catch(() => undefined)

  return liste && liste.exitCode !== null && liste.exitCode <= 1
    ? liste.stdout.split(/\r?\n/).some(ad => IMZA_UYESI.test(ad))
    : undefined
}

/** Yapısı olmayan bir metin: satır satır, tek gövde. */
const duzBelge = (metin: string): Belge => ({
  ust: [],
  govde: satirla(metin).map(satir => ({ parcalar: satir === '' ? [] : [{ metin: satir }] })),
  alt: [],
  gorsel: '',
})

/**
 * Belgenin yapısı ve metni. Şablon alanı taşıyan belgede alanların değeri önce
 * yerine konur; konamıyorsa belge şablondaki hâliyle verilir, sebebi `alan`da.
 */
function belgeYapisi(xml: string, metin: string, kesik: boolean, ogeler: string): Yapi & Pick<Belge, 'alan' | 'gorsel'> {
  const kok = xmlAgaci(xml, kesik)
  const sayi = ogeler.match(/<(?:image|barcode)\b/g)?.length
  const olduguGibi = (alan?: AlanDurumu) => ({
    ...(yapiCoz(kok, metin, kesik) ?? duzBelge(yerTutuculariSil(metin, ogeler, kesik))),
    ...(alan ? { alan } : {}),
    gorsel: sayi ? `${kesik ? 'en az ' : ''}${sayi}` : '',
  })

  if (!kok) {
    // Ağaç kurulamadı: alan olup olmadığı yalnız etiketlerden anlaşılır.
    return /\sfieldName\s*=/.test(ogeler) && /<data\b/.test(xml)
      ? olduguGibi({ adiyla: 'öğe ağacı okunamadı', kesin: false })
      : olduguGibi()
  }

  if (!alanVarMi(kok)) {
    return olduguGibi()
  }

  if (kesik) {
    // Veri bölümü öğelerden sonra gelir, kesiğin ötesinde kalır: varlığı ancak metinden anlaşılır.
    return adiylaDuranVarMi(kok, metin)
      ? olduguGibi({ adiyla: 'content.xml 4 MiB sınırında kesildi, veri bölümü görülemiyor', kesin: false })
      : olduguGibi()
  }

  const veri = veriBolumu(kok)

  if (!veri) {
    return olduguGibi()
  }

  try {
    const { kok: acik, havuz, bos, gizli, gorsel } = alanlariCoz(kok, veri, metin)
    const yapi = yapiCoz(acik, havuz, false)

    return yapi
      ? { ...yapi, ...(bos || gizli ? { alan: { bos, gizli } } : {}), gorsel: gorsel ? String(gorsel) : '' }
      : olduguGibi({ adiyla: 'açılan belgenin yapısı kurulamadı', kesin: true })
  } catch (hata) {
    return olduguGibi({ adiyla: mesaj(hata), kesin: true })
  }
}

/** Arşivi açıp belgeyi çıkarır: satır sonları LF'ye indirgenmiş, yer tutucular silinmiş. */
async function udfBelgesi($: EngineInterface, yol: string): Promise<Belge> {
  const { xml: ham, kesik, listele } = await contentXml($, yol)
  // XML 1.0 §2.11: ayrıştırıcı CRLF ve tek CR'yi, CDATA içinde de, LF'ye çevirir.
  // UDF'nin eleman ofsetleri de bu indirgenmiş metne göredir.
  const xml = ham.replace(/\r\n?/g, '\n')
  const icerik = icerikMetni(xml)

  if (icerik?.kapandi) {
    return {
      ...belgeYapisi(xml, icerik.metin, kesik, ogeListesi(xml, icerik.bitis)),
      ...(listele ? { listele } : {}),
    }
  }

  if (kesik) {
    throw new Error('content.xml 4 MiB sınırını aşıyor ve metin sınırın ötesine taşıyor')
  }

  if (icerik) {
    throw new Error('content.xml bozuk: <content> öğesi kapanmıyor')
  }

  const dava = davaMetni(xml)

  if (dava === '') {
    throw new Error('UYAP dava dökümünde dolu bir alan yok')
  }

  if (dava !== null) {
    return duzBelge(dava)
  }

  // <content> öğesi olmayan, şablon dışı yazılmış belgeler: ilk CDATA metindir.
  // indexOf ile: tembel bir ifade kapanmayan her `<![CDATA[` için sona kadar tarardı.
  const cdata = xml.indexOf('<![CDATA[')
  const cdataSonu = cdata < 0 ? -1 : xml.indexOf(']]>', cdata + 9)

  if (cdataSonu >= 0) {
    return { ...duzBelge(xml.slice(cdata + 9, cdataSonu)), ...(listele ? { listele } : {}) }
  }

  throw new Error('content.xml içinde metin bulunamadı')
}

/** Şablon alanlarının eksikleri, panelin uyarı satırı için. */
const alanUyarilari = (alan: AlanDurumu | undefined): string[] =>
  !alan ? []
  : 'adiyla' in alan ? [`şablon alanlarının değeri değil adı görünüyor${alan.kesin ? '' : ' olabilir'}`]
  : [
      ...(alan.bos ? [`${alan.bos} şablon alanının verisi yok, yeri boş`] : []),
      ...(alan.gizli ? [`${alan.gizli} şablon bölümünün verisi yok, gösterilmiyor`] : []),
    ]

/** Şablon alanlarının eksikleri, modele giden not olarak. */
const alanNotlari = (alan: AlanDurumu | undefined): string[] =>
  !alan ? []
  : 'adiyla' in alan ? [
      `DİKKAT: Belge UYAP şablon alanları taşıyor ve çözülemedi (${alan.adiyla}). ` +
        (alan.kesin
          ? 'Alanların değeri yerine adı yazılı, gerçek değerler bu metinde yok; '
          : 'Alanların değeri yerine adı yazılı olabilir; ') +
        "belgenin tam metni ancak UYAP'ta görülür.",
    ]
  : [
      ...(alan.bos
        ? [`UYAP şablonundaki ${alan.bos} alanın değeri dosyada yok; yeri, UYAP'taki gibi, boş bırakıldı.`]
        : []),
      ...(alan.gizli
        ? [`UYAP şablonunun ${alan.gizli} bölümü (parça, paragraf ya da tablo satırı) için dosyada veri yok; UYAP'taki gibi gösterilmedi.`]
        : []),
    ]

/** Satırlara böler; varlık olarak yazılmış (`&#13;`) bir CR de satır sonu sayılır. */
const satirla = (metin: string) => (metin === '' ? [] : metin.split(/\r\n?|\n/))

/**
 * Panelde çizilecek satır: sekmeler 8'lik duraklara açılır (terminal genişliği
 * sekmeyi 0 sayar, satır çerçeveden taşar), denetim karakterleri atılır (ESC
 * dizisi terminale komut olarak gider), boş satır tek boşlukla yer tutar.
 */
function ekranParcalari(parcalar: Parca[]): Parca[] {
  const cikti: Parca[] = []
  let sutun = 0

  for (const parca of parcalar) {
    let metin = ''

    for (const harf of parca.metin.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')) {
      const yazilan = harf === '\t' ? ' '.repeat(8 - (sutun % 8)) : harf

      metin += yazilan
      sutun += yazilan.length
    }

    if (metin !== '') {
      cikti.push({ ...parca, metin })
    }
  }

  return cikti.length ? cikti : [{ metin: ' ' }]
}

/** Satırın panelde çizilecek hâli; çizime sığmayan satır biçimini bırakıp bölünür. */
function ekranSatirlari(satir: Satir, soluk: boolean): Satir[] {
  const parcalar = ekranParcalari(satir.parcalar)
  const metin = satirMetni({ parcalar })
  const ek = { ...(satir.hiza ? { hiza: satir.hiza } : {}), ...(soluk ? { soluk: true as const } : {}) }

  return metin.length > PARCA || parcalar.length > SATIR_PARCASI
    ? parcala(metin).map(p => ({ parcalar: [{ metin: p }], ...ek }))
    : [{ parcalar, ...ek }]
}

/**
 * Tek satır bir çizimin sınırını aşmasın diye uzun satır parçalanır; kesim bir
 * vekil çiftinin (emoji gibi BMP dışı bir karakterin) ortasına düşmez.
 */
function parcala(satir: string): string[] {
  const parcalar: string[] = []
  let bas = 0

  while (satir.length - bas > PARCA) {
    const kod = satir.charCodeAt(bas + PARCA - 1)
    const son = bas + PARCA - (kod >= 0xd800 && kod <= 0xdbff ? 1 : 0)

    parcalar.push(satir.slice(bas, son))
    bas = son
  }

  parcalar.push(satir.slice(bas))

  return parcalar
}

/** Bir satırın çizimde tuttuğu düğüm: Text ve metni, her ek parça için bir çift, hizalayan kutu. */
const satirDugumu = (s: Satir) => (s.parcalar.length > 1 ? 1 + 2 * s.parcalar.length : 2) + (s.hiza ? 1 : 0)

const topla = (sayilar: number[]) => sayilar.reduce((a, b) => a + b, 0)

/** Belgenin blokları, çizilecekleri öğeler olarak. */
function panelOgeleri(bloklar: Blok[], soluk = false): PanelOgesi[] {
  const satirOgesi = (satir: Satir): PanelOgesi => ({
    satir,
    karakter: satirMetni(satir).length,
    dugum: satirDugumu(satir),
  })

  return bloklar.flatMap((blok): PanelOgesi[] => {
    if (!('hucreler' in blok)) {
      return ekranSatirlari(blok, soluk).map(satirOgesi)
    }

    const hucreler = blok.hucreler.map(h => ({
      en: h.en,
      satirlar: satirlari(h.bloklar).flatMap(s => ekranSatirlari(s, soluk)),
    }))
    const tumu = hucreler.flatMap(h => h.satirlar)
    const karakter = topla(tumu.map(s => satirMetni(s).length))
    // Satırın kutusu, hücre kutuları ve tablonun çerçevesi.
    const dugum = 2 + hucreler.length + topla(tumu.map(satirDugumu))

    // Tek hücreli tablo bir çerçeveden ibaret; bir bölüme sığmayan satır ise
    // bölünebilsin diye satır satır çizilir.
    return hucreler.length > 1 && karakter <= BOLUM_KARAKTER && dugum <= BOLUM_DUGUM
      ? [{ tablo: blok.tablo, hucreler, karakter, dugum }]
      : tumu.map(satirOgesi)
  })
}

/** Öğeleri motorun çizim sınırının altında kalan bölümlere ayırır. */
function bolumle(ogeler: PanelOgesi[]): number[] {
  const baslar = [0]
  let karakter = 0
  let dugum = 0

  ogeler.forEach((oge, i) => {
    if (dugum > 0 && (karakter + oge.karakter > BOLUM_KARAKTER || dugum + oge.dugum > BOLUM_DUGUM)) {
      baslar.push(i)
      karakter = 0
      dugum = 0
    }

    karakter += oge.karakter
    dugum += oge.dugum
  })

  return baslar
}

/** Read şemasının semanticNumber'ı gibi: "10" gibi bir metni sayıya çevirir. */
const sayiyaCevir = (n: unknown): unknown => {
  if (typeof n !== 'string') return n
  const t = n.trim()
  return /^[-+]?\d+(\.\d+)?$/.test(t) ? Number(t) : n
}

/** Read şemasının kuralı: yok, ya da en az `enAz` olan bir tamsayı. */
function satirSayisi(ad: string, ham: unknown, enAz: number): { n?: number; hata?: string } {
  const n = sayiyaCevir(ham)

  if (n === undefined) {
    return {}
  }

  if (typeof n === 'number' && Number.isInteger(n) && n >= enAz) {
    return { n }
  }

  return { hata: `${ad} en az ${enAz} olan bir tamsayı olmalı (verilen: ${JSON.stringify(ham)}).` }
}

/**
 * Yolun bütün bağları çözülmüş gerçek hâli; çözülemiyorsa undefined. İzin
 * zincirinden önce ve sonra karşılaştırılır.
 */
async function gercekYol($: EngineInterface, yol: string): Promise<string | undefined> {
  const durum = await $.fs.stat(yol, { resolve: true }).catch(() => undefined)

  return durum?.realPath
}

/** Bağlamın doluluğu; okunamazsa ya da henüz bir yanıt yoksa undefined. */
async function baglam($: EngineInterface): Promise<Baglam | undefined> {
  try {
    const { context } = await $.session.usage()

    return context.tokens === undefined
      ? undefined
      : { window: context.window, tokens: context.tokens }
  } catch {
    return undefined
  }
}

/**
 * Bir okumada döndürülecek en fazla karakter. `allow_large` bütünü ister; o
 * zaman da bağlamın boş kalan yarısıyla sınırlanır, model kendini boğmasın.
 * Aynı yanıttaki okumaların hepsi aynı `tokens`'ı görür ve eşzamanlı da
 * çalışabilir; o yarıyı defterden düşerek paylaşırlar, yeni bir yanıt defteri
 * sıfırlar. Hiçbir okuma normal bir sayfadan az almaz.
 */
function okumaSiniri(durum: Baglam | undefined, defter: Defter): number {
  if (!durum) {
    return SAYFA
  }

  if (defter.tokens !== durum.tokens) {
    defter.tokens = durum.tokens
    defter.harcanan = 0
  }

  const pay = Math.floor((durum.window - durum.tokens) * 0.5 * KARAKTER_TOKEN) - defter.harcanan

  return Math.max(SAYFA, pay)
}

/**
 * /udf argümanı: `@` öneki, tırnak ve terminale sürüklemenin ters bölü
 * kaçışları. Windows'ta ve sürücü harfli ya da UNC (`\\sunucu\...`) bir yolda
 * ters bölü ayraçtır; başka yerde kaçış yalnız kabuğun özel karakterlerinden
 * önce çözülür, bu yüzden `belgeler\a.udf` gibi bir yol da bozulmaz.
 */
function argYolu(args: string, windows: boolean): string {
  const ham = args.trim().replace(/^@/, '')
  const tirnakli = /^(['"])([\s\S]*)\1$/.exec(ham)

  if (tirnakli) {
    return tirnakli[2] ?? ''
  }

  if (windows || /^[A-Za-z]:[\\/]/.test(ham) || ham.startsWith('\\\\')) {
    return ham
  }

  return ham.replace(/\\([\s'"()[\]{}&;|<>$`*?!#~=%^,\\])/g, '$1')
}

/**
 * Sağ tıklanan yerdeki .udf yolu. Bağlantıyı ve kodu model ya da okunan bir
 * sayfa yazmış olabilir; kişi yalnız satırın adına tıklar. Bu yüzden ağ yolu
 * (`\\sunucu\...`, `file://sunucu/...`: açmak Windows'ta o sunucuya kimlik
 * bilgisi gönderir) ve başka şemalar burada hiç önerilmez.
 */
function menuYolu(ham: string, baglanti: boolean): string | undefined {
  let yol = ham.trim()

  if (baglanti) {
    try {
      yol = decodeURIComponent(yol.replace(/[?#].*$/s, '').replace(/^file:\/\/(?=\/)/i, ''))
    } catch {
      return undefined
    }

    // file:///C:/... sürücü harfinin önünde bir bölü bırakır.
    yol = yol.replace(/^\/(?=[A-Za-z]:[\\/])/, '')
  }

  const uygun =
    udfMu(yol) &&
    yol.length <= 1024 &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(yol) &&
    !/^[\\/]{2}/.test(yol) &&
    !/^[A-Za-z][A-Za-z\d+.-]+:/.test(yol)

  return uygun ? yol : undefined
}

/**
 * Belgeyi panelde açar. Read'e yazılmış izin kuralları burada da uygulanır.
 * Kişi kendisi istediğinde (komutu yazdı, menüden seçti) onay sorulmaz; 'ask'
 * gereken bir yol, istek başka bir yerden (bir eklenti, bir kanal, başka bir
 * oturum) geldiyse açılmaz. `koy`, açılan belgeyi panelin okuyacağı yere yazar.
 */
async function panelde(
  $: EngineInterface,
  ham: string,
  kisiMi: boolean,
  koy: (belge: AcikBelge) => void,
): Promise<{ text: string; exitCode?: number }> {
  try {
    const yol = await mutlakYol($, ham)

    if (cekirdekYonlendirmesi(yol)) {
      return { text: `${kisaAd(yol)} çekirdeğin yönlendirdiği bir yazımla açılamaz; dosyanın kendi yolunu verin.`, exitCode: 1 }
    }

    const karar = await $.tool.check({ tool: 'Read', input: { file_path: yol } })

    if (karar.decision === 'deny') {
      return { text: `${kisaAd(yol)} açılamadı: ${karar.reason ?? 'okuma izni yok'}`, exitCode: 1 }
    }

    if (karar.decision === 'ask' && !kisiMi) {
      return {
        text: `${kisaAd(yol)} okumak onay gerektiriyor; /udf komutunu kendiniz yazın.`,
        exitCode: 1,
      }
    }

    const belge = await udfBelgesi($, yol)
    const imzali = await imzaliMi($, belge.listele)
    const satirlar = [belge.ust, belge.govde, belge.alt].flatMap(b => metneDok(b).satirlar)
    const ogeler = [...panelOgeleri(belge.ust, true), ...panelOgeleri(belge.govde), ...panelOgeleri(belge.alt, true)]
    const bolumler = bolumle(ogeler)

    koy({
      yol,
      ogeler,
      bolumler,
      satir: satirlar.length,
      uyari: [
        ...(imzali ? ['e-imza paketi var, doğrulanmadı'] : []),
        ...(belge.gorsel ? [`${belge.gorsel} görsel gösterilmiyor`] : []),
        ...alanUyarilari(belge.alan),
      ].join(' · '),
    })
    await update($, bolum, () => 0)
    await update($, surum, n => n + 1)

    const acilan = await $.ui.open({ id: PANE, title: `UDF — ${kisaAd(yol)}` })
    const bolumNotu = bolumler.length > 1 ? ` Panelde ${bolumler.length} bölüm halinde.` : ''
    const ozet =
      `${kisaAd(yol)} açıldı: ${satirlar.length} satır, ${satirlar.join('\n').length} karakter.${bolumNotu}`

    return { text: acilan.isPlaced ? ozet : `${ozet} Panel şu an çizilemiyor: ${acilan.reason}` }
  } catch (hata) {
    return { text: `${kisaAd(ham)} açılamadı: ${mesaj(hata)}`, exitCode: 1 }
  }
}

/** Sağ tık menüsünden: panel açıldıysa söz gerekmez, açılamadıysa sebebi bildirimde. */
async function menudenAc($: EngineInterface, yol: string, koy: (belge: AcikBelge) => void): Promise<void> {
  const { text, exitCode } = await panelde($, yol, true, koy)

  if (exitCode) {
    $.ui.toast(text)
  }
}

/**
 * Menü satırı: "UDF'yi panelde aç", altında açılacak mutlak yol; kişi onu
 * görerek seçer. Tıklanan yer bir .udf göstermiyorsa undefined.
 */
async function menuSatiri(
  $: EngineInterface,
  e: Parameters<EngineInterface['ui']['resolve']>[0],
  ham: string | undefined,
  baglanti: boolean,
  koy: (belge: AcikBelge) => void,
) {
  const verilen = menuYolu(ham ?? '', baglanti)
  const yol = verilen === undefined ? undefined : await mutlakYol($, verilen).catch(() => undefined)

  if (yol === undefined) {
    return undefined
  }

  const { Button, Text } = $.ui.resolve(e)

  return (
    <Button key="udf-ac" onPress={() => menudenAc($, yol, koy)}>
      UDF'yi panelde aç <Text dimColor>{yol}</Text>
    </Button>
  )
}

export const register: Register = on => {
  // Açık belge ve okuma defteri bu yüklemenin kendi belleğinde durur; her
  // yükleme temiz başlar.
  let acikBelge: AcikBelge | undefined
  const defter: Defter = { tokens: -1, harcanan: 0 }
  const koy = (belge: AcikBelge) => {
    acikBelge = belge
  }

  // Read bir .udf okuduğunda araç metni değil zip'in ham baytlarını görür. Hook,
  // motorun izin zincirini yürüttükten sonra zip'ten çıkan düz metni Read'in
  // kendi çıktı şemasıyla döndürür. Eşleyici kayıtta: başka bir dosyanın
  // okunması bu hook'a hiç uğramaz.
  on('tool.call', { tool: 'Read', file_path: /\.udf$/i }, async ($, e, next) => {
    const ad = kisaAd(e.file_path)

    // Hook şema doğrulamasından önce çalışır: Read'in kendi kuralı burada uygulanır.
    const offset = satirSayisi('offset', e.offset, 0)
    const limit = satirSayisi('limit', e.limit, 1)
    const girdiHatasi = offset.hata ?? limit.hata

    if (girdiHatasi !== undefined) {
      return { deny: `InputValidationError: ${girdiHatasi}` }
    }

    // İzin kuralları mutlak yola göre yazılır; sorgu da okuma da aynı yolu kullanır.
    const yol = await mutlakYol($, e.file_path)

    if (cekirdekYonlendirmesi(yol)) {
      return { deny: `${$.plugin.name}: ${ad} çekirdeğin yönlendirdiği bir yazımla verildi; gerçek yolu doğrulanamadığından metin verilmedi.` }
    }

    // Kural reddi kesin: araç hiç çalışmadan.
    const karar = await $.tool.check({ tool: 'Read', input: { file_path: yol } })

    if (karar.decision === 'deny') {
      return { deny: karar.reason ?? `${ad} için okuma izni yok.` }
    }

    const once = await gercekYol($, yol)

    // İzin diyaloğu, kullanıcının PreToolUse hook'ları ve auto modun
    // sınıflandırıcısı motorun zincirinde, next'in içinde çalışır; check onları
    // sormaz. Zincir aynı dosyanın tek satırlık okumasıyla yürütülür, çıktısı
    // atılır. Modelin pages ve allow_large alanları zincire gitmez: Read girdiyi
    // izinden önce denetler, geçersiz bir değer izin hiç sorulmadan hata verirdi.
    const { pages: _pages, allow_large: _buyuk, ...yalin } = e
    const zincir = await next({ ...yalin, file_path: yol, offset: 1, limit: 1 })

    // Read bir .udf'yi (uzantısı ikili listesinde yok) hatasız, ham bayt olarak
    // okur. Zincirden gelen her ret ve hata (diyalogda ret, hook ya da
    // sınıflandırıcı reddi, dosyanın yokluğu) olduğu gibi döner. Hata metnine
    // bakılmaz: onu kullanıcı da bir hook da yazabilir.
    if (zincir.deny !== undefined || zincir.isError) {
      return zincir
    }

    // İzin yalnız zincirin okuduğu dosya için alındı. Bir PreToolUse hook'u
    // (updatedInput) ya da alttaki bir hook okumayı başka bir dosyaya çevirdiyse
    // sonuç o dosyanın yolunu taşır; özgün dosya açılmaz.
    // `file_unchanged`: aynı dosya yeniden okunurken eski sürümlerin cevabı.
    const okuma = zincir.result as { type?: string; file?: { filePath?: string } } | undefined
    const ayniDosya =
      (okuma?.type === 'text' || okuma?.type === 'file_unchanged') && okuma.file?.filePath === yol

    if (!ayniDosya) {
      return { deny: `${$.plugin.name}: bir hook okumayı başka bir dosyaya yönlendirdi; ${ad} metni verilmedi.` }
    }

    // Zincir izni bu yolun çözüldüğü dosya için verdi. Bağ arada değiştirildiyse
    // izni sorulmamış bir dosya açılmasın; arşiv o gerçek yoldan açılır.
    const sonra = await gercekYol($, yol)

    if (once !== sonra) {
      return { deny: `${$.plugin.name}: ${ad} okuma sırasında başka bir dosyaya döndü; metin verilmedi.` }
    }

    let belge: Belge

    try {
      belge = await udfBelgesi($, sonra ?? yol)
    } catch (hata) {
      // Gerçek Read'in sonucu ham zip baytları; sebebi söyleyip duruyoruz.
      return { deny: `${$.plugin.name}: ${ad} açılamadı: ${mesaj(hata)}` }
    }

    // Alt bilgi belgenin sonunda: dosyada gövdeden önce yazılı durur.
    const ust = metneDok(belge.ust)
    const govde = metneDok(belge.govde)
    const alt = metneDok(belge.alt)
    const satirlar = [...ust.satirlar, ...govde.satirlar, ...alt.satirlar]
    // Read şemasının anlamsal boolean'ı gibi: "true" metni de true sayılır.
    const buyuk = e.allow_large === true || (e.allow_large as unknown) === 'true'
    const basla = Math.max(1, offset.n ?? 1) // offset 0, çekirdekteki gibi, baştan demek
    const istenen =
      limit.n === undefined ? satirlar.length : Math.min(satirlar.length, basla - 1 + limit.n)
    // Bağlam ölçüsü ana döngünün; bir alt ajanın penceresi o değil, alt ajan
    // allow_large'da da normal bir sayfa alır.
    const durum = buyuk && e.agentId === undefined ? await baglam($) : undefined
    const imzali = basla === 1 && (await imzaliMi($, belge.listele))

    // Buradan sona kadar await yok: sınırı okuyan ile harcamayı yazan arasına
    // aynı yanıttaki başka bir okuma giremez.
    const sinir = okumaSiniri(durum, defter)

    let son = istenen
    let toplam = 0

    for (let i = basla - 1; i < istenen; i++) {
      toplam += (satirlar[i]?.length ?? 0) + ONEK

      if (toplam > sinir && i > basla - 1) {
        son = i
        break
      }
    }

    const kesildi = son < istenen
    const dilim = satirlar.slice(basla - 1, son)

    if (durum) {
      defter.harcanan += dilim.reduce((t, s) => t + s.length + ONEK, 0)
    }

    const okunan: OkunanDosya = {
      type: 'text',
      file: {
        filePath: e.file_path,
        content: dilim.join('\n'),
        numLines: dilim.length,
        startLine: basla,
        totalLines: satirlar.length,
        ...(kesildi && limit.n === undefined ? { truncatedByTokenCap: true } : {}),
      },
    }

    const notlar = [
      `${ad} bir UDF'den çıkarılmış düz metin; dosyanın kendisi metin değil, Write ya da Edit ile değiştirilemez.`,
    ]

    if (dilim.length && (ust.tablo || govde.tablo || alt.tablo)) {
      notlar.push(
        'Tablo satırları `| hücre | hücre |` biçiminde; hücre içindeki satır sonu `<br>`, `|` işareti `\\|` yazıldı.',
      )
    }

    // Belgenin bütününe ilişkin olanlar yalnız baştan okunurken söylenir.
    if (basla === 1) {
      const ustSonu = ust.satirlar.length
      const altBasi = satirlar.length - alt.satirlar.length

      if (ustSonu) {
        notlar.push(`Satır 1-${ustSonu} üst bilgi, belgenin gövdesi değil.`)
      }

      if (alt.satirlar.length) {
        notlar.push(`Satır ${altBasi + 1}-${satirlar.length} alt bilgi, belgenin gövdesi değil.`)
      }

      if (belge.gorsel) {
        notlar.push(`Belgede ${belge.gorsel} görsel ya da barkod var; içerikleri bu metinde yok.`)
      }

      notlar.push(...alanNotlari(belge.alan))

      if (imzali) {
        notlar.push('Arşivde e-imza paketi var; imza doğrulanmadı, kimin imzaladığı okunmadı.')
      }
    }

    if (kesildi) {
      const bitis = basla + dilim.length - 1

      notlar.push(
        `${ad} tek okumaya sığmadı: ${basla}-${bitis}. satırlar verildi, dosya ` +
          `${satirlar.length} satır. Devamı için offset: ${bitis + 1} ile oku` +
          (buyuk ? '.' : '; tamamı gerçekten gerekiyorsa allow_large: true.'),
      )
    }

    const cevap: ToolCallResult<'Read'> = { result: okunan, context: notlar }

    return cevap
  }).catch(($, e, next) => ({
    // Beklenmeyen hata ya da süre aşımı: ham zip'e düşülmez.
    deny: `${$.plugin.name}: ${kisaAd(e.file_path)} açılamadı: ${next.error.message ?? 'süre aşıldı'}`,
  }))

  // İkinci kat: motor okunmamış dosyaya yazmayı zaten reddeder, ama düz metin
  // olarak okunan bir UDF'ye bir yazma aracı zip'i (e-imzası dahil) metinle ezer.
  // Motorun yazacağı dosyanın adı .udf ise, yeni dosyada da, yazma reddedilir.
  // Eşleyici adında `.udf` geçen her yolu alır; kararı çözülmüş ad verir.
  on('tool.call', { tool: 'Write', file_path: /\.udf/i }, ($, e, next) =>
    udfeYazar(e.file_path) ? { deny: UDF_YAZILMAZ } : next(e),
  ).catch(($, e, next) => (next.called ? next(e) : { deny: UDF_YAZILMAZ }))

  on('tool.call', { tool: 'Edit', file_path: /\.udf/i }, ($, e, next) =>
    udfeYazar(e.file_path) ? { deny: UDF_YAZILMAZ } : next(e),
  ).catch(($, e, next) => (next.called ? next(e) : { deny: UDF_YAZILMAZ }))

  on('tool.call', { tool: 'NotebookEdit', notebook_path: /\.udf/i }, ($, e, next) =>
    udfeYazar(e.notebook_path) ? { deny: UDF_YAZILMAZ } : next(e),
  ).catch(($, e, next) => (next.called ? next(e) : { deny: UDF_YAZILMAZ }))

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'udf',
      description: 'Bir UDF dosyasını metin olarak panelde açar',
      argumentHint: '<dosya yolu>',
    })

    return next(e)
  })

  on('command.run', { command: 'udf' }, async ($, e) => {
    // Windows'ta (oturum dizini sürücü harfli) ters bölü her zaman ayraçtır.
    const cwd = await $.session.cwd().catch(() => '')
    const ham = argYolu(e.args, /^[A-Za-z]:/.test(cwd))

    if (!ham) {
      if (!acikBelge) {
        return { text: 'Kullanım: /udf <dosya.udf yolu>' }
      }

      const acilan = await $.ui.open({ id: PANE, title: `UDF — ${kisaAd(acikBelge.yol)}` })
      const ozet = `${kisaAd(acikBelge.yol)} yeniden açıldı.`

      return { text: acilan.isPlaced ? ozet : `${ozet} Panel şu an çizilemiyor: ${acilan.reason}` }
    }

    if (!udfMu(ham)) {
      return { text: `${kisaAd(ham)} bir .udf dosyası değil.`, exitCode: 1 }
    }

    return panelde($, ham, KISI_KOKENI.has(e.origin.kind), koy)
  }).catch(($, e, next) => ({
    text: `/udf başarısız: ${next.error.message ?? 'süre aşıldı'}`,
    exitCode: 1,
  }))

  // Masaüstünde sağ tık: bir .udf'yi gösteren bağlantı, kod ya da seçim
  // üzerinde "UDF'yi panelde aç". Menüyü tanımayan sürümlerde hiç çağrılmaz.
  on('ui.render', { component: 'ContextMenu', props: { link: { href: /\.udf/i } } }, async ($, e, next) =>
    (await menuSatiri($, e, e.props.link?.href, true, koy)) ?? next(e),
  )

  on('ui.render', { component: 'ContextMenu', props: { code: { text: /\.udf\s*$/i } } }, async ($, e, next) =>
    (await menuSatiri($, e, e.props.code?.text, false, koy)) ?? next(e),
  )

  on('ui.render', { component: 'ContextMenu', props: { selection: { text: /\.udf\s*$/i } } }, async ($, e, next) =>
    (await menuSatiri($, e, e.props.selection?.text, false, koy)) ?? next(e),
  )

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)

    // Sayaç okunur ki yeni bir /udf paneli yeniden çizdirsin; metin modülde.
    await read($, surum)

    const acik = acikBelge

    if (!acik) {
      return (
        <Box flexDirection="column">
          <Text dimColor>Henüz bir UDF açılmadı. /udf &lt;dosya yolu&gt;</Text>
        </Box>
      )
    }

    const toplam = Math.max(1, acik.bolumler.length)
    const k = Math.min(Math.max(0, await read($, bolum)), toplam - 1)
    const bas = acik.bolumler[k] ?? 0
    const son = acik.bolumler[k + 1] ?? acik.ogeler.length

    // Göreli adım: çizim yenilenmeden gelen ikinci basış da bir bölüm daha
    // ilerletir. Kaydırma yapılamazsa (pencere o arada kıpırdadı) bölüm yine
    // değişir; yalnız eski kaydırma konumunda açılır.
    const git = (adim: 1 | -1) => () => {
      void update($, bolum, n => Math.min(Math.max(0, n + adim), toplam - 1)).then(() =>
        $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined),
      )
    }

    const bicim = (p: Parca) => ({
      ...(p.kalin ? { bold: true } : {}),
      ...(p.italik ? { italic: true } : {}),
      ...(p.altiCizili ? { underline: true } : {}),
      ...(p.ustuCizili ? { strikethrough: true } : {}),
    })

    const satirCiz = (s: Satir) => {
      const renk = s.soluk ? { dimColor: true } : {}
      const [tek] = s.parcalar
      const yazi =
        s.parcalar.length === 1 && tek ? (
          <Text wrap="wrap" {...renk} {...bicim(tek)}>{tek.metin}</Text>
        ) : (
          <Text wrap="wrap" {...renk}>
            {s.parcalar.map(p => <Text {...bicim(p)}>{p.metin}</Text>)}
          </Text>
        )

      return s.hiza ? (
        <Box flexDirection="row" justifyContent={s.hiza === 'orta' ? 'center' : 'flex-end'}>{yazi}</Box>
      ) : yazi
    }

    // Aynı tablonun art arda satırları tek çerçevede toplanır.
    const govde: ReturnType<typeof satirCiz>[] = []

    for (let i = bas; i < son; ) {
      const oge = acik.ogeler[i]

      if (!oge || 'satir' in oge) {
        if (oge) govde.push(satirCiz(oge.satir))
        i += 1
        continue
      }

      const satirlar: ReturnType<typeof satirCiz>[] = []

      for (let t = acik.ogeler[i]; i < son && t && 'tablo' in t && t.tablo === oge.tablo; t = acik.ogeler[i]) {
        satirlar.push(
          <Box flexDirection="row">
            {t.hucreler.map(hucre => (
              <Box flexDirection="column" width={`${hucre.en}%`} paddingRight={1}>
                {hucre.satirlar.map(satirCiz)}
              </Box>
            ))}
          </Box>,
        )
        i += 1
      }

      govde.push(<Box flexDirection="column" borderStyle="round" borderDimColor>{satirlar}</Box>)
    }

    // Kaydırma motorun: bölümün tamamı çizilir, pencereyi motor scroll.offset'e
    // göre kaydırır. Ağaç bodyRows'a kırpılırsa sığar ve hiç kaydırılamaz.
    return (
      <Box flexDirection="column">
        <Text dimColor wrap="truncate-end">
          {kisaAd(acik.yol)} · {acik.satir} satır
          {toplam > 1 ? ` · bölüm ${k + 1}/${toplam}` : ''}
        </Text>
        {acik.uyari ? <Text dimColor wrap="wrap">{acik.uyari}</Text> : null}
        {govde}
        {toplam > 1 ? (
          <Box flexDirection="row" gap={1}>
            {k > 0 ? <Button key="onceki" label="◀ Önceki bölüm" onPress={git(-1)} /> : null}
            {k < toplam - 1 ? (
              <Button key="sonraki" label="Sonraki bölüm ▶" onPress={git(1)} />
            ) : null}
          </Box>
        ) : null}
      </Box>
    )
  })
}
