/**
 * Verify the Triangle Agency links we plan to ship: report HTTP status, content
 * type and a byte snippet. CDN links must be fetched with GET (HEAD is 404).
 *
 * Usage: node dsh-plugin-trpg/scripts/check-ta-links.mjs
 */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

const files = [
  'Triangle_Agency_Sample_Pages.pdf',
  'The_Vault_Sample_Missions_Dead_Quiet_and_Nosedive.pdf',
  'Triangle_Agency_-_Character_Organization_Sheets_-_For_Print.pdf',
  'Triangle_Agency_-_Character_Organization_Sheets_-_Form-Fillable.pdf',
  'Triangle_Agency_Third_Party_Publishing_License_and_Style_Guide.pdf',
]

const cdn = files.map(
  (name) => `https://cdn.shopify.com/s/files/1/0581/0464/3719/files/${name}`,
)
const shopCdn = files.map(
  (name) => `https://shop.hauntedtable.games/cdn/shop/files/${name}`,
)

const pages = [
  'https://shop.hauntedtable.games/',
  'https://shop.hauntedtable.games/pages/resources',
  'https://www.bo3studio.com/',
  'https://www.bo3studio.com/index.php?m=home&c=View&a=index&aid=134',
  'https://modiphius.net/collections/triangle-agency',
  'https://hauntedtable.itch.io/',
  'https://itch.io/c/6698379/community-content-crossovers',
  'https://discord.hauntedtable.games',
  'https://www.drivethrurpg.com/en/product/505881/triangle-agency',
  'https://www.drivethrurpg.com/en/product/505957/The-Vault-Missions-for-Triangle-Agency',
  'https://forum.bo3studio.com/d/38-triangle-agency2025',
  'https://forum.bo3studio.com/d/85-san-jiao-ji-gou-min-jian-arckuo-zhan-ji-lu',
  'https://forum.bo3studio.com/d/87-shou-rong-ku-da-tu-xi-san-jiao-ji-gou-x-fist-ultralian-dong-kuo-zhan-zhuang-jia-you-shi-nei-ce-kai-qi',
]

async function probe(url, method = 'GET') {
  const started = Date.now()
  try {
    const response = await fetch(url, {
      method,
      headers: {
        'user-agent': UA,
        accept: '*/*',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        ...(method === 'GET' ? { range: 'bytes=0-1023' } : {}),
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    })
    const buffer = Buffer.from(await response.arrayBuffer())
    const head = buffer.subarray(0, 24).toString('latin1').replace(/\s+/g, ' ')
    return { status: response.status, type: response.headers.get('content-type') ?? '', bytes: buffer.length, head, ms: Date.now() - started }
  } catch (error) {
    return { status: 'ERR', type: '', bytes: 0, head: String(error?.message ?? error).slice(0, 80), ms: Date.now() - started }
  }
}

const rows = []
for (const url of cdn) rows.push(['cdn', url, await probe(url)])
for (const url of shopCdn) rows.push(['shopcdn', url, await probe(url)])
for (const url of pages) rows.push(['page', url, await probe(url)])

for (const [group, url, result] of rows) {
  console.log(`${result.status}\t${result.type.split(';')[0]}\t${result.bytes}B\t${result.ms}ms\t${group}\t${url.slice(0, 110)}\t${result.head}`)
}
