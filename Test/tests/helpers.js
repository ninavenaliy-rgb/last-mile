// Общий стаб canvas для headless-тестов: update() игры не трогает контекст,
// рендер в тестах не вызываем, поэтому getContext может вернуть null.

export function makeCanvas() {
  return { width: 1280, height: 720, getContext: () => null };
}
