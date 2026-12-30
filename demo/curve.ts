// Draw y ∝ exp(-z²/2) in standard-deviation units. The SVG also travels with exported notes.
export function curve() {
  const x = (z: number) => 360 + z * 100
  const y = (z: number) => 181 - 164 * Math.exp((-z * z) / 2)
  let path = ''
  for (let i = -350; i <= 350; i++) {
    const z = i / 100
    path += (path ? 'L' : 'M') + x(z).toFixed(1) + ' ' + y(z).toFixed(2)
  }
  const ticks = [-3, -2, -1, 0, 1, 2, 3]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 222" width="720" height="222">
  <defs>
    <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
      <stop stop-color="#5487ff" stop-opacity=".42"/><stop offset="1" stop-color="#8abaff" stop-opacity=".13"/>
    </linearGradient>
    <pattern id="grid" x="10" y="1" width="50" height="45" patternUnits="userSpaceOnUse">
      <path d="M0 45 V0H50" stroke="#d8e0ef" stroke-width="1.1" fill="none"/>
    </pattern>
  </defs>
  <rect x="10" y="1" width="700" height="180" fill="url(#grid)"/>
  <path d="${path}V181H10Z" fill="url(#area)"/>
  ${ticks
    .map(
      (z, i) => `
    <path d="M${x(z)} 181V${y(z)}" stroke="#5184ed" stroke-width="1.3" stroke-dasharray="4 4"/>
    <path d="M${x(z)} 181v5" stroke="#98a6be"/>
    <text x="${x(z)}" y="207" text-anchor="middle" font-family="Times New Roman,serif" font-size="17" font-style="italic" fill="#364562">${['μ − 3σ', 'μ − 2σ', 'μ − σ', 'μ', 'μ + σ', 'μ + 2σ', 'μ + 3σ'][i]}</text>`,
    )
    .join('')}
  <path d="M7 181H713" stroke="#a2afc7" stroke-width="1.2"/>
  <path d="${path}" stroke="#2965f6" stroke-width="3" fill="none" stroke-linecap="round"/>
  ${[-1, 0, 1].map((z) => `<circle cx="${x(z)}" cy="${y(z)}" r="5" fill="#2965f6" stroke="white" stroke-width="2"/>`).join('')}
  </svg>`
  return 'data:image/svg+xml;base64,' + btoa(String.fromCharCode(...new TextEncoder().encode(svg)))
}
