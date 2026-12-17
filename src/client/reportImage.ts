import type { HiveAgentView, SwarmSnapshot, Translate } from './model'
import { bestWorkerOf, levelOf } from './model'
import { formatCompact, formatDuration, formatInt } from './utils'

export function reportElapsedOf(snapshot: SwarmSnapshot): number {
  if (snapshot.firstAt === undefined) return 0
  const end = snapshot.phase === 'working' ? Date.now() : (snapshot.lastAt ?? snapshot.firstAt)
  return Math.max(0, end - snapshot.firstAt)
}

export function reportIsLive(snapshot: SwarmSnapshot): boolean {
  return snapshot.phase !== 'victory'
}

export function reportPlainText(snapshot: SwarmSnapshot, t: Translate): string {
  const done = snapshot.tasks.filter(task => task.status === 'completed').length
  const mvp = bestWorkerOf(snapshot.agents)
  const level = levelOf(snapshot.peakAgents)
  const live = reportIsLive(snapshot)
  const lines = [
    `${t(live ? 'report.titleLive' : 'report.title')} · ${snapshot.title}`,
    `${t(!live ? 'report.subtitle' : snapshot.phase === 'idle' ? 'report.idle' : 'report.subtitleLive')}`,
    '',
    `${t('report.stats.agents')}: ${snapshot.peakAgents || snapshot.agents.length}`,
    `${t('report.stats.tokens')}: ${formatInt(snapshot.totals.inTokens + snapshot.totals.outTokens)}`,
    `${t('report.stats.out')}: ${formatInt(snapshot.totals.outTokens)}`,
    `${t('report.stats.tools')}: ${formatInt(snapshot.totals.toolCalls)}`,
    `${t('report.stats.writes')}: ${formatInt(snapshot.totals.writeOps)}`,
    `${t('report.stats.tasks')}: ${snapshot.tasks.length > 0 ? `${done}/${snapshot.tasks.length}` : t('hud.stat.noBoard')}`,
    `${t('report.stats.errors')}: ${formatInt(snapshot.totals.toolErrors)}`,
    `${t('report.stats.bestCombo')}: ${snapshot.bestCombo}`,
    `${t('report.stats.elapsed')}: ${formatDuration(reportElapsedOf(snapshot))}`,
    `${t('hud.label.level')}: Lv.${level.level} ${t(level.key)}`,
  ]
  if (mvp !== null) lines.push('', `${t('report.mvp')}: ${t('report.mvpLine', { name: mvp.displayName, tokens: formatCompact(mvp.tokensOut), tools: mvp.toolCalls })}`)
  lines.push('', `${t('report.members')}:`)
  for (const agent of snapshot.agents) {
    lines.push(`- ${t('report.memberLine', { name: agent.displayName, tokens: formatCompact(agent.tokensOut), tools: agent.toolCalls })}`)
  }
  lines.push('', `Hive Link · dsh-hive-link · ${new Date().toLocaleString()}`)
  return lines.join('\n')
}

function wrapLines(g: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = []
  let rest = text
  while (rest.length > 0 && lines.length < maxLines) {
    if (g.measureText(rest).width <= maxWidth) { lines.push(rest); rest = ''; break }
    let cut = rest.length - 1
    while (cut > 1 && g.measureText(rest.slice(0, cut)).width > maxWidth) cut -= 1
    if (lines.length === maxLines - 1) {
      let tail = rest.slice(0, cut)
      while (tail.length > 0 && g.measureText(`${tail}…`).width > maxWidth) tail = tail.slice(0, -1)
      lines.push(`${tail}…`); rest = ''; break
    }
    lines.push(rest.slice(0, cut)); rest = rest.slice(cut)
  }
  return lines
}

function fitText(g: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (g.measureText(text).width <= maxWidth) return text
  let out = text
  while (out.length > 1 && g.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1)
  return `${out}…`
}

export async function reportImageBlob(snapshot: SwarmSnapshot, t: Translate): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  const W = 1200
  const H = 860
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d')
  if (g === null) return null
  const PAPER = '#FFFDF7'
  const INK = '#262A32'
  const MUTED = '#665845'
  const DEEP_AMBER = '#83530D'
  const SEAL = '#F7AB21'
  const RULE = 'rgba(27, 24, 19, 0.26)'
  const RULE_SOFT = 'rgba(27, 24, 19, 0.12)'
  const SERIF = '"Avenir Next", "PingFang SC", sans-serif'
  const SANS = '"Avenir Next", "Helvetica Neue", "PingFang SC", sans-serif'
  const MONO = '"SF Mono", ui-monospace, Menlo, monospace'
  const live = reportIsLive(snapshot)

  const bg = g.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#FFF0C6')
  bg.addColorStop(0.55, PAPER)
  bg.addColorStop(1, '#E5F8F3')
  g.fillStyle = bg
  g.fillRect(0, 0, W, H)
  g.textBaseline = 'alphabetic'
  g.textAlign = 'left'
  // Masthead.
  g.fillStyle = '#73551F'
  g.font = `500 14px ${MONO}`
  g.fillText('HIVE LINK  /  HARVEST', 72, 86)
  g.fillStyle = INK
  g.font = `700 82px ${SERIF}`
  g.fillText(t(live ? 'report.titleLive' : 'report.title'), 66, 182)
  g.fillStyle = INK
  g.font = `700 25px ${SERIF}`
  g.fillText(fitText(g, snapshot.title, 760), 72, 230)
  const level = levelOf(snapshot.peakAgents)
  g.fillStyle = MUTED
  g.font = `500 16px ${SANS}`
  g.fillText(fitText(g, `Lv.${level.level} ${t(level.key)}  ·  ${t(!live ? 'report.subtitle' : snapshot.phase === 'idle' ? 'report.idle' : 'report.subtitleLive')}  ·  ${t('report.stats.elapsed')} ${formatDuration(reportElapsedOf(snapshot))}`, 950), 72, 260)

  g.save()
  g.translate(W - 170, 140)
  g.rotate(-0.3)
  for (const sign of [-1, 1]) {
    g.beginPath()
    g.ellipse(sign * 23, -42, 22, 38, sign * 0.65, 0, 2 * Math.PI)
    g.fillStyle = '#D5EBFF'
    g.fill()
  }
  g.beginPath()
  g.roundRect(-68, -34, 136, 86, 43)
  g.fillStyle = SEAL
  g.fill()
  g.clip()
  g.fillStyle = INK
  for (const x of [0, 35]) g.fillRect(x, -34, 16, 86)
  g.beginPath()
  g.arc(-38, 0, 7, 0, 2 * Math.PI)
  g.fill()
  g.restore()

  // Stats ledger: 4 × 2, hairlines only.
  const done = snapshot.tasks.filter(task => task.status === 'completed').length
  const stats: [string, string][] = [
    [t('report.stats.agents'), String(snapshot.peakAgents || snapshot.agents.length)],
    [t('report.stats.out'), formatCompact(snapshot.totals.outTokens)],
    [t('report.stats.tokens'), formatCompact(snapshot.totals.inTokens + snapshot.totals.outTokens)],
    [t('report.stats.tools'), formatInt(snapshot.totals.toolCalls)],
    [t('report.stats.writes'), formatInt(snapshot.totals.writeOps)],
    [t('report.stats.tasks'), snapshot.tasks.length > 0 ? `${done}/${snapshot.tasks.length}` : '—'],
    [t('report.stats.bestCombo'), String(snapshot.bestCombo)],
    [t('report.stats.errors'), formatInt(snapshot.totals.toolErrors)],
  ]
  const statsRows: [string, string][][] = [stats.slice(0, 4), stats.slice(4, 8)]
  const colW = (W - 144) / 4
  g.fillStyle = RULE
  g.fillRect(72, 296, W - 144, 1)
  statsRows.forEach((row, r) => {
    const top = 296 + r * 130
    row.forEach(([label, value], c) => {
      const x = 72 + c * colW + (c === 0 ? 0 : 16)
      if (c > 0) {
        g.fillStyle = RULE_SOFT
        g.fillRect(72 + c * colW, top + 14, 1, 100)
      }
      g.fillStyle = MUTED
      g.font = `600 13px ${SANS}`
      g.fillText(fitText(g, label, colW - 34), x, top + 34)
      const amber = c === 1
      g.fillStyle = amber ? DEEP_AMBER : INK
      g.font = amber ? `700 46px ${SERIF}` : `400 40px ${MONO}`
      g.fillText(fitText(g, value, colW - 34), x, top + 96)
    })
    g.fillStyle = r === 0 ? RULE_SOFT : RULE
    g.fillRect(72, top + 124, W - 144, 1)
  })

  // MVP & roster, two editorial columns.
  const lowerTop = 588
  const mvp = bestWorkerOf(snapshot.agents)
  g.fillStyle = '#C8912B'
  g.fillRect(72, lowerTop - 10, 2, 150)
  g.fillStyle = '#73551F'
  g.font = `700 12px ${SANS}`
  g.fillText(t('report.mvp').toUpperCase(), 94, lowerTop + 12)
  g.textAlign = 'left'
  if (mvp !== null) {
    g.fillStyle = INK
    g.font = `700 32px ${SERIF}`
    const name = fitText(g, mvp.displayName, 400)
    g.fillText(name, 94, lowerTop + 56)
    if (mvp.label !== undefined && mvp.label.trim() !== '') {
      const nameW = g.measureText(name).width
      g.font = `500 12px ${SANS}`
      const tag = fitText(g, mvp.label, 190)
      const tagW = g.measureText(tag).width + 16
      const tagX = 94 + nameW + 14
      if (tagX + tagW < 600) {
        g.strokeStyle = 'rgba(138, 106, 46, 0.5)'
        g.lineWidth = 1
        g.strokeRect(tagX + 0.5, lowerTop + 30.5, tagW, 23)
        g.fillStyle = '#7A5A20'
        g.fillText(tag, tagX + 8, lowerTop + 47)
      }
    }
    g.fillStyle = MUTED
    g.font = `500 16px ${SANS}`
    const line = t('report.mvpLine', { name: mvp.displayName, tokens: formatCompact(mvp.tokensOut), tools: mvp.toolCalls }).replace(/^ · /, '')
    wrapLines(g, line, 472, 2).forEach((row, i) => g.fillText(row, 94, lowerTop + 89 + i * 25))
  } else {
    g.fillStyle = MUTED
    g.font = `500 22px ${SERIF}`
    g.fillText(t('report.noTasks'), 94, lowerTop + 60)
  }

  g.fillStyle = MUTED
  g.font = `700 12px ${SANS}`
  g.fillText(t('report.members').toUpperCase(), 648, lowerTop + 12)
  g.fillStyle = RULE_SOFT
  g.fillRect(648, lowerTop + 26, W - 72 - 648, 1)
  const roster = snapshot.agents.slice(0, snapshot.agents.length > 6 ? 5 : 6)
  roster.forEach((agent: HiveAgentView, i: number) => {
    const y = lowerTop + 52 + i * 27
    g.fillStyle = INK
    g.font = `500 17px ${SERIF}`
    g.fillText(fitText(g, agent.displayName, 290), 648, y)
    g.textAlign = 'right'
    g.fillStyle = MUTED
    g.font = `400 13px ${MONO}`
    g.fillText(`${formatCompact(agent.tokensOut)}  ·  ${agent.toolCalls}`, W - 72, y)
    g.textAlign = 'left'
    g.fillStyle = RULE_SOFT
    g.fillRect(648, y + 8, W - 72 - 648, 1)
  })
  if (snapshot.agents.length > roster.length) {
    g.fillStyle = MUTED
    g.font = `400 13px ${MONO}`
    g.fillText(`+${snapshot.agents.length - roster.length}`, 648, lowerTop + 52 + roster.length * 27)
  }

  // Note and colophon.
  g.fillStyle = MUTED
  g.font = `400 12.5px ${SANS}`
  g.fillText(fitText(g, t('report.observedNote'), W - 144), 72, 792)
  g.fillStyle = RULE
  g.fillRect(72, 808, W - 144, 1)
  g.fillStyle = MUTED
  g.font = `500 12px ${MONO}`
  g.fillText('Hive Link  ·  Sunlit Garden', 72, 834)
  g.textAlign = 'right'
  g.fillText(new Date().toLocaleString(), W - 72, 834)
  g.textAlign = 'left'

  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob(blob => resolve(blob), 'image/png')
    } catch {
      resolve(null)
    }
  })
}
