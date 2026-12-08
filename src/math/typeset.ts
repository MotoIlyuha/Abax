export interface MathPicture {
  latex: string;
  math: string;
  mathml: string;
  ratio: number;
  image: HTMLImageElement;
}

interface PictureEntry {
  ready?: MathPicture;
  promise: Promise<MathPicture>;
}

export function warmMathTypesetting() {
  return import('./typeset-engine');
}

export function createMathPictures(onReady: () => void, maxEntries = 96) {
  const entries = new Map<string, PictureEntry>();

  function picture(latex: string, color: string): PictureEntry {
    const key = JSON.stringify([latex, color]);
    const existing = entries.get(key);
    if (existing) {
      entries.delete(key);
      entries.set(key, existing);
      return existing;
    }
    const entry: PictureEntry = {
      promise: warmMathTypesetting().then(async ({ typesetMath }) => {
        const { svg, ...formula } = typesetMath(latex, color);
        const image = new Image();
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        await image.decode();
        const result = { ...formula, image };
        entry.ready = result;
        onReady();
        return result;
      }),
    };
    entries.set(key, entry);
    if (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
    void entry.promise.catch(() => {});
    return entry;
  }

  return picture;
}
