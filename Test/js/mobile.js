// Решение о показе подсказки «поверни телефон».
// Подсказка нужна ТОЛЬКО на тач-устройстве в портретной ориентации:
// десктоп с мышью (даже в узком окне или с открытым DevTools) — никогда.

export function shouldShowRotateHint(hasTouch, isPortrait) {
  return hasTouch && isPortrait;
}
