/** XML'in önceden tanımlı ve sayısal karakter varlıklarını çözer. */
const ADLI: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

export const varliklariCoz = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (tam, ad: string) => {
    if (!ad.startsWith('#')) return ADLI[ad] ?? tam
    const kod = ad[1] === 'x' ? parseInt(ad.slice(2), 16) : parseInt(ad.slice(1), 10)
    return kod > 0 && kod <= 0x10ffff ? String.fromCodePoint(kod) : tam
  })

/** XML ağacında bir öğe; çocukları metin (CDATA ya da çözülmüş düz metin) ve öğeler, belge sırasıyla. */
export type XmlOgesi = { ad: string; nitelikler: [string, string][]; cocuklar: (XmlOgesi | string)[] }

/** Açılış etiketi: tırnaklı nitelik değerindeki `>` etiketi bitirmez, ad her harfi (ş, İ) taşır. */
const ACILIS = /<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y
const NITELIK = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

/**
 * Küçük, yığınlı bir XML okuyucusu: yorum, işlem talimatı ve DOCTYPE atlanır;
 * CDATA olduğu gibi, düz metin varlıkları çözülerek metin olur. Kök öğeyi
 * döndürür; etiketler eşleşmiyorsa ya da belge yarımsa null.
 *
 * `yarim`: belgenin sonu kesilmiş (4 MiB sınırı). O zaman kesiğe kadar okunan
 * ağaç döner; kesiğin ortasında kaldığı öğe ağaca girmez.
 */
export function xmlAgaci(xml: string, yarim = false): XmlOgesi | null {
  const belge: XmlOgesi = { ad: '', nitelikler: [], cocuklar: [] }
  const yigin = [belge]
  let i = 0

  while (i < xml.length) {
    const ust = yigin[yigin.length - 1] ?? belge
    let son: number

    if (xml[i] !== '<') {
      son = xml.indexOf('<', i)
      son = son < 0 ? xml.length : son
      ust.cocuklar.push(varliklariCoz(xml.slice(i, son)))
      i = son
    } else if (xml.startsWith('<![CDATA[', i)) {
      son = xml.indexOf(']]>', i + 9)
      if (son < 0) break
      ust.cocuklar.push(xml.slice(i + 9, son))
      i = son + 3
    } else if (xml.startsWith('<!--', i)) {
      son = xml.indexOf('-->', i + 4)
      if (son < 0) break
      i = son + 3
    } else if (xml.startsWith('<?', i)) {
      son = xml.indexOf('?>', i + 2)
      if (son < 0) break
      i = son + 2
    } else if (xml.startsWith('<!', i)) {
      // DOCTYPE ya da başka bir bildirim: tırnak dışındaki ilk `>`'de biter;
      // iç altküme (`[...]`) içindeki `>` ve tırnaklı `]` onu bitirmez.
      son = bildirimSonu(xml, i)
      if (son < 0) break
      i = son + 1
    } else if (xml.startsWith('</', i)) {
      son = xml.indexOf('>', i + 2)
      if (son < 0) break
      if (yigin.length < 2 || xml.slice(i + 2, son).trim() !== ust.ad) return null
      yigin.pop()
      i = son + 1
    } else {
      ACILIS.lastIndex = i
      const etiket = ACILIS.exec(xml)
      if (!etiket) break
      const oge: XmlOgesi = {
        ad: etiket[1] ?? '',
        nitelikler: [...(etiket[2] ?? '').matchAll(NITELIK)].map(
          // XML 1.0 §3.3.3: nitelikteki çıplak sekme ve satır sonu boşluk sayılır.
          (n): [string, string] => [n[1] ?? '', varliklariCoz((n[2] ?? n[3] ?? '').replace(/[\t\n\r]/g, ' '))],
        ),
        cocuklar: [],
      }
      ust.cocuklar.push(oge)
      if (etiket[3] !== '/') yigin.push(oge)
      i = ACILIS.lastIndex
    }
  }

  // Belge tek bir kök öğedir; ondan önce ya da sonra yalnız boşluk olabilir.
  const kokler = belge.cocuklar.filter((c): c is XmlOgesi => typeof c !== 'string')

  if (yarim) {
    return kokler[0] ?? null
  }

  const fazlasi = belge.cocuklar.some(c => typeof c === 'string' && c.trim() !== '')

  return i >= xml.length && yigin.length === 1 && kokler.length === 1 && !fazlasi ? (kokler[0] ?? null) : null
}

/**
 * `<!` ile başlayan bildirimin bittiği `>`'nin yeri; yoksa -1. Tırnaklı
 * literallerin ve iç altkümenin (`[...]`) içindeki `>` ile `]` sayılmaz.
 * Tek geçiştir: belgenin geri kalanını her bildirim için yeniden taramaz.
 */
function bildirimSonu(xml: string, i: number): number {
  let tirnak = ''
  let altKume = false

  for (let k = i + 2; k < xml.length; k++) {
    const c = xml[k]

    if (tirnak) {
      if (c === tirnak) tirnak = ''
    } else if (c === '"' || c === "'") {
      tirnak = c
    } else if (c === '[') {
      altKume = true
    } else if (c === ']') {
      altKume = false
    } else if (c === '>' && !altKume) {
      return k
    }
  }

  return -1
}
