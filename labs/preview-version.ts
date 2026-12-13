export async function showPreviewVersion(element: HTMLElement): Promise<void> {
  try {
    const response = await fetch('/preview-version.json', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    const { version, ref, commit } = (await response.json()) as { version: string; ref: string; commit: string };
    if (!version || !ref || !/^[0-9a-f]{40}$/.test(commit)) throw new Error();
    element.textContent = `${version} · ${ref} · ${commit}`;
  } catch {
    element.textContent = 'Сведения о сборке недоступны.';
  }
}
