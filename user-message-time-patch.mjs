export function __ocMountUserMessageTime(footer, meta, readCreated, renderEffect) {
  const time = meta.ownerDocument.createElement("time");
  time.dataset.slot = "oc-user-message-time";
  time.dir = "ltr";
  time.style.flex = "none";
  time.style.fontVariantNumeric = "tabular-nums";
  meta.prepend(time);

  const pad = value => String(value).padStart(2, "0");
  renderEffect(() => {
    const created = readCreated();
    const date = new Date(Number.isFinite(created) ? created : NaN);
    if (Number.isNaN(date.getTime())) {
      time.hidden = true;
      time.textContent = "";
      time.removeAttribute("datetime");
      footer.style.removeProperty("opacity");
      return;
    }
    const day = `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    time.dateTime = date.toISOString();
    time.textContent = `${day} ${clock}`;
    time.hidden = false;
    footer.style.opacity = "1";
  });
}

export function patchUserMessageTime(source) {
  const templates = [...source.matchAll(/([\w$]+)=[\w$]+\(`<div data-slot=user-message-copy-wrapper><span data-slot=user-message-meta-wrap><span data-slot=user-message-meta>`\)/g)];
  const footers = [...source.matchAll(/get when\(\)\{return ([\w$]+)\(\)\|\|([\w$]+)\(\)\},get children\(\)\{var ([\w$]+)=([\w$]+)\(\),([\w$]+)=\3\.firstChild\.firstChild;return (?=[\w$]+\(\5,)/g)]
    .filter(match => match[4] === templates[0]?.[1]);
  const menuTimes = [...source.matchAll(/([\w$]+)=\(\)=>\{let [\w$]+=new Date\(([\w$]+)\.message\.time\.created\),/g)];
  if (templates.length !== 1 || footers.length !== 1 || menuTimes.length !== 1) {
    throw new Error("无法唯一定位用户消息信息栏。");
  }

  const [footer, body, pending, footerNode, , meta] = footers[0];
  const [menuTime, format, props] = menuTimes[0];
  const readAt = menuTimes[0].index;
  const footerAt = footers[0].index;
  // Resolve the message and Solid render-effect bindings from the native
  // menu's <time> element; keep that menu and its actions untouched.
  const menu = source.slice(readAt + menuTime.length, footerAt);
  const nativeTime = [...menu.matchAll(/return [\w$]+\(([\w$]+),([\w$]+)\),([\w$]+)\(\(\)=>[\w$]+\(\1,`datetime`,new Date\(([\w$]+)\.message\.time\.created\)\.toISOString\(\)\)\)/g)]
    .filter(match => match[2] === format && match[4] === props);
  const groupedFooter = [...menu.matchAll(/meta:\+!([\w$]+)\(\)(?=,top:\+!![\w$]+\(\),bottom:\+!!\1\(\)\})/g)];
  if (nativeTime.length !== 1 || groupedFooter.length !== 1 || !menu.includes("ui.message.forkMessage")) {
    throw new Error("无法验证用户消息的原生时间和操作菜单。");
  }

  const read = `__ocReadSentTime=()=>${props}.actions?.pending?.status(${props}.message.id)==null?${props}.message.time?.created:void 0,`;
  const hasTime = "Number.isFinite(__ocReadSentTime())";
  // Keep neighboring bubbles grouped without collapsing their timestamps.
  const [grouped, hasNext] = groupedFooter[0];
  const groupedAt = groupedFooter[0].index;
  const patchedMenu = menu.slice(0, groupedAt) + `meta:+(${hasTime}||!${hasNext}())` + menu.slice(groupedAt + grouped.length);
  const patchedFooter = footer.replace(`return ${body}()||${pending}()`, `return ${body}()||${pending}()||${hasTime}`) +
    `__ocMountUserMessageTime(${footerNode},${meta},__ocReadSentTime,${nativeTime[0][3]}),`;
  return `${__ocMountUserMessageTime}\n` + source.slice(0, readAt) + read + menuTime + patchedMenu +
    patchedFooter + source.slice(footerAt + footer.length);
}
