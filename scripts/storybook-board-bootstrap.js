// Имена ключей доски в примере отделены даже при публикации на одном домене.
(() => {
  const name = new URLSearchParams(location.search).get('story') || 'default';
  const prefix = 'abax-storybook:' + name + ':';
  for (const kind of ['localStorage', 'sessionStorage']) {
    const source = window[kind];
    const keys = () =>
      Array.from({ length: source.length }, (_, i) => source.key(i)).filter((key) => key?.startsWith(prefix));
    Object.defineProperty(window, kind, {
      value: {
        getItem: (key) => source.getItem(prefix + key),
        setItem: (key, value) => source.setItem(prefix + key, value),
        removeItem: (key) => source.removeItem(prefix + key),
        key: (i) => keys()[i]?.slice(prefix.length) ?? null,
        clear: () => keys().forEach((key) => source.removeItem(key)),
        get length() {
          return keys().length;
        },
      },
    });
  }
  const database = window.indexedDB;
  const open = database.open.bind(database);
  database.open = (name, version) => open('abax-storybook:' + name, version);
})();
