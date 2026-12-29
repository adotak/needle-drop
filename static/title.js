// The album title, sized so that long and short ones both look right.

const el = document.getElementById("name");

export function setTitle(text) {
  if (el.textContent === text) return;
  el.textContent = text;
  fit();
}

function fit() {
  const most = innerWidth < 820 ? 32 : innerHeight < 680 ? 30 : Math.min(52, innerHeight * 0.056);
  const n = el.textContent.length;
  el.style.fontSize = `${n > 44 ? most * 0.62 : n > 24 ? most * 0.78 : most}px`;
}
addEventListener("resize", fit);
