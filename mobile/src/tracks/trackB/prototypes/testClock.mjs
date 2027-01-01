// Opt-in for a full mobile Vitest run. Leave npm, the sync script, Git and Chrome on wall time.
export const anchorDate = '2027-01-01'
export const anchorTime = anchorDate + 'T13:30:00.000+08:00'

if (process.env.VITEST === 'true' && process.env.npm_lifecycle_event === 'test') {
  const { mock } = await import('node:test')
  mock.timers.enable({ apis: ['Date'], now: Date.parse(anchorTime) })
}
