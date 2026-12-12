export function estimateText(text: string): number {
  let weight = 0;
  for (let i = 0; i < text.length; i++) weight += text.charCodeAt(i) < 128 ? 1 : 3;
  return Math.ceil(weight / 4);
}
