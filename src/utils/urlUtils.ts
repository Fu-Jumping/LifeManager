export const resolveAppAssetUrl = (relativePath: string) => {
  const clean = String(relativePath).replace(/^\/+/, '');
  return new URL(clean, window.location.href).toString();
};

export const filePathToLifeManagerFileUrl = (filePath: string) => {
  const normalized = String(filePath).replace(/\\/g, '/');
  const encoded = normalized.split('/').map((seg) => encodeURIComponent(seg)).join('/');
  return `lifemanager-file:///${encoded}`;
};
