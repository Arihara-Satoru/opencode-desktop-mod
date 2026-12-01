export function browserLinkItems(properties, window, locale, shell, dialog) {
  const frame = properties.frame;
  const contents = window?.webContents;
  // Do not attach the desktop action to an embedded browser or a subframe.
  const isDesktopFrame = () => frame && !frame.isDestroyed() && contents?.mainFrame === frame &&
    frame.url.startsWith("oc://renderer/");
  if (!isDesktopFrame()) return [];
  if (typeof properties.linkURL !== "string" || !/^https?:\/\//i.test(properties.linkURL)) return [];

  let url;
  try { url = new URL(properties.linkURL); } catch { return []; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return [];

  const chinese = /^(?:zh(?:-|$)|zht$)/i.test(locale);
  const label = chinese ? "在默认浏览器中打开" : "Open in Default Browser";
  return [{
    id: "ocOpenInDefaultBrowser",
    label,
    async click() {
      if (!isDesktopFrame()) return;
      try {
        await shell.openExternal(url.href);
      } catch {
        dialog.showErrorBox(label, chinese ? "无法打开网页链接。" : "Could not open the web link.");
      }
    },
  }];
}

export function patchBrowserLinkMenu(source) {
  // Add to OpenCode's existing electron-context-menu template rather than
  // registering a second Electron listener that competes with Copy Link.
  const registration = /import\(([`'"])electron-context-menu\1\)\);[\w$]+\(\{[^\r\n]*?append:\([\w$]+,([\w$]+)\)=>(\2\.isEditable\?[\w$]+\(\):\[\])(?=\}\)\})/g;
  const matches = [...source.matchAll(registration)];
  const electron = [...source.matchAll(/import\{([^{}]+)\}from([`'"])electron\2/g)];
  const electronName = name => electron[0]?.[1].split(",").map(specifier => specifier.trim().split(/\s+as\s+/))
    .find(([exported]) => exported === name)?.at(-1);
  const shell = electronName("shell"), dialog = electronName("dialog");
  if (matches.length !== 1 || electron.length !== 1 || !shell || !dialog) {
    throw new Error("无法唯一定位原生链接菜单。");
  }
  const locales = [...source.matchAll(/function ([\w$]+)\(\)\{return [\w$]+\.locale\}/g)];
  const locale = locales.length === 1 ? `${locales[0][1]}()` : `"en"`;
  const [match, , props, nativeItems] = matches[0];
  const callback = `append:(__ocLinkActions,${props},__ocLinkWindow)=>[
    ...(${nativeItems}),
    ...(${browserLinkItems})(${props},__ocLinkWindow,${locale},${shell},${dialog}),
  ]`;
  const start = matches[0].index + match.lastIndexOf("append:");
  return source.slice(0, start) + callback + source.slice(matches[0].index + match.length);
}
