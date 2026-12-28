// A small original sprite, drawn large and soft the way image models return "pixel art".
const rows = [
  '................................',
  '...........kkkkkkkkk............',
  '..........kaaaabbbbbk...........',
  '.........kaaaaabbbbbbk..........',
  '.........kaakkkkkkkbbk..........',
  '.........kakyyykyyykbk..........',
  '.........kakywykywykbk..........',
  '.........kaakkkkkkkbbk..........',
  '..........kbbbbbccccck..........',
  '......kkkkkkkkkkkkkkkkkkkk......',
  '.....kooookaaabbbbbbckoooook....',
  '....koooppkaabbbkkbbckppooook...',
  '....kooppkkaabbkyykbckkpppook...',
  '....kopppkkabbbkyykbckkppppok...',
  '....kkkkkkkabbbbkkbbckkkkkkkk...',
  '....kaabbk.kbbbbbbcck.kaabbk....',
  '....kaabbk.kkkkkkkkkk.kaabbk....',
  '....kabbck.kppooooppk.kabbck....',
  '...kkkkkkkkkpooooooopkkkkkkkk...',
  '...kaabbbk.kkkkkkkkkk.kaabbbk...',
  '...kabbbck.kaabkkaabk.kabbbck...',
  '...kbkkbck.kaabkkaabk.kbkkbck...',
  '...kk..kk..kabbkkabbk.kk..kk....',
  '..........kkkkkkkkkkkk..........',
  '..........koopkk.koopkk.........',
  '..........koppk..koppkk.........',
  '..........koppk..koppk..........',
  '.........kkkkkkkkkkkkkk.........',
  '.........kaabbbkkaabbbk.........',
  '.........kabbbckkabbbck.........',
  '.........kkkkkkkkkkkkkk.........',
  '................................',
]
const colors: Record<string, string> = {
  k: '#08080c',
  a: '#a4a5b2',
  b: '#62636e',
  c: '#3a3c46',
  y: '#ffb633',
  w: '#fff2a8',
  o: '#c26e28',
  p: '#914e22',
}
export async function sampleFile() {
  const scale = 16,
    sharp = document.createElement('canvas'),
    canvas = document.createElement('canvas')
  sharp.width = sharp.height = canvas.width = canvas.height = rows.length * scale
  const ctx = sharp.getContext('2d')!
  rows.forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (!colors[c]) return
      ctx.fillStyle = colors[c]
      ctx.fillRect(x * scale, y * scale, scale, scale)
    }),
  )
  const soft = canvas.getContext('2d')!
  soft.filter = 'blur(1.6px)'
  soft.drawImage(sharp, 0, 0)
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))
  return new File([blob!], '示例机甲.png', { type: 'image/png' })
}
