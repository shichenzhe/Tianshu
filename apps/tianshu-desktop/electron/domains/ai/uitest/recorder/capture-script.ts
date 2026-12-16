// electron/domains/ai/uitest/recorder/capture-script.ts
/**
 * 录制注入脚本源（第二批 Task 2，spec R16/R17 前置）：Task 3 RecorderHost
 * 经 context.addInitScript(CAPTURE_SCRIPT) 注入录制页——document 捕获阶段
 * 事件捕获 + 语义定位链就地计算（R16：ariaSnapshot ref 不可注入获取，role
 * +name 与 aria.ts 折算语义对齐——testId 优先 / role 带 name / placeholder
 * / label / text 兜底 / css 最后）+ 拾取模式（Pick Locator/断言拾取共用）
 * + 导航检测（URL 轮询 + pagehide）+ 页顶录制指示条（spec 待裁定 1 已裁
 * 保留，i18n 不进注入脚本——硬编码双语文案并集）。
 *
 * 装配契约（Task 3）：exposeBinding("__tianshuRec") 先于 addInitScript——
 * 脚本求值时 window.__tianshuRec 已是 exposeBinding 注入的 send 函数，脚本
 * 先将其捕获为局部 send、再把同名全局替换为命名空间对象 { pick,
 * pickCancel, computeChain, __emitForTest }；事件经 send 上抛（exposeBinding
 * 的天然异步回环）。jsdom 求值环境无此函数时（typeof send === "function"
 * 防御）事件缓存在 __events 数组，供单测断言。
 *
 * 防重入：window.__tianshuRec.__installed 标记幂等——不能退化为「已存在即
 * return」（会把 exposeBinding 预置的 send 函数误判为已初始化，真实页面
 * 恒早退）；addInitScript 全量导航会重注入（新 realm 天然干净），本守卫
 * 防同文档重复求值（双监听/双指示条）。
 *
 * 事件载荷形态与 recorder-fold 的 RecorderEvent 对齐（PA 批 5 后脚本上抛
 * 十二态）：click / input / change / keydown / navigate 五态原样；change 按
 * 元素类型分流——勾选框 / 单选框发 toggle（带 checked）、文件输入发
 * filechange（只带 File.name 数组——录制器不读本机文件内容），这三类输入
 * 自身的 click / input 与其上的 dblclick 不上抛；新增 dblclick /
 * contextmenu / dragstart / drop（带链）与 dragend（不带链）。frames 由
 * host 侧 enrich、seal 由 host 追加，脚本不发；拾取结果 pick 态为 host
 * 侧 binding 分拣，不进 fold 流。
 *
 * 主 frame 守卫（PA 批 5 修 D5）：「同源链接只发 navigate」仅主 frame
 * （window.top === window）生效，子 frame 里点链接照常发 click（重放时在
 * frame 内点一下，frame 自然跳转）；子 frame 的 navigate 载荷由 host 丢弃。
 *
 * 脚本字符串内为自含 IIFE、零依赖纯 ES5（无箭头/模板字面量/let-const）；
 * TAG_ROLE_MAP 经 JSON.stringify 内嵌——导出表即脚本表，无第二份漂移面；
 * 导出的 getRoleOf 与脚本内同名函数为镜像实现（computeChain 单测经脚本
 * 命名空间间接覆盖脚本侧副本）。
 */

/**
 * tagName 小写 → ARIA 隐式 role 纯数据表（spec：独立导出为纯数据表单测）。
 * input 的 role 随 type 分岔，以 `input@<type>` 复合键登记变体、裸 `input`
 * 为文本类缺省（textbox）——getRoleOf 对 input 元素先查变体键、未登记回退
 * 裸键（如 email → textbox）。
 */
export const TAG_ROLE_MAP: Record<string, string> = {
  a: "link",
  button: "button",
  input: "textbox",
  "input@checkbox": "checkbox",
  "input@radio": "radio",
  "input@button": "button",
  "input@submit": "button",
  textarea: "textbox",
  select: "combobox",
  option: "option",
  nav: "navigation",
  main: "main",
  header: "banner",
  footer: "contentinfo",
  aside: "complementary",
  form: "form",
  li: "listitem",
};

/** input 的查表键：type 变体已登记用变体键，否则回退裸 input 键 */
function roleKeyOf(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (tag !== "input") return tag;
  const type = (el.getAttribute("type") ?? "").toLowerCase();
  return TAG_ROLE_MAP[`input@${type}`] ? `input@${type}` : "input";
}

/**
 * 元素语义 role：ARIA role 属性优先（空白修剪），次查 TAG_ROLE_MAP；
 * 未命中返回 null（computeChain 跳过 role 层）。
 */
export function getRoleOf(el: Element): string | null {
  const ariaRole = el.getAttribute("role");
  if (ariaRole !== null && ariaRole.trim()) return ariaRole.trim();
  return TAG_ROLE_MAP[roleKeyOf(el)] ?? null;
}

/**
 * 注入脚本源（addInitScript 字符串）：内部挂 window.__tianshuRec 命名空间
 * （pick/pickCancel/computeChain/__events；__emitForTest 仅测试环境预置
 * 页面哨兵 __TIANSHU_UITEST_TEST__ 时挂——第三批 spec §3-4 预置门）。
 */
export const CAPTURE_SCRIPT = `
(() => {
  if (window.__tianshuRec && window.__tianshuRec.__installed) { return; }
  var send = typeof window.__tianshuRec === "function" ? window.__tianshuRec : null;
  var events = [];
  var TAG_ROLE_MAP = ${JSON.stringify(TAG_ROLE_MAP)};
  var NAME_MAX = 80;
  var POLL_MS = 300;
  var pickMode = null;
  var hovered = null;
  var overlay = null;

  function now() { return Date.now(); }

  function emit(event) {
    if (typeof send === "function") {
      try {
        var r = send(event);
        if (r && typeof r.catch === "function") { r.catch(function () {}); }
      } catch (e) { /* binding 通道异常不反噬页面 */ }
    } else {
      events.push(event);
    }
  }

  function norm(raw) {
    return String(raw == null ? "" : raw).replace(/\\s+/g, " ").trim();
  }

  function roleKeyOf(el) {
    var tag = el.tagName.toLowerCase();
    if (tag !== "input") { return tag; }
    var type = (el.getAttribute("type") || "").toLowerCase();
    return TAG_ROLE_MAP["input@" + type] ? "input@" + type : "input";
  }

  function getRoleOf(el) {
    var aria = el.getAttribute("role");
    if (aria && norm(aria)) { return norm(aria); }
    return TAG_ROLE_MAP[roleKeyOf(el)] || null;
  }

  // innerText 优先（真实渲染文本），jsdom 未实现时回退 textContent
  function textOf(el) {
    var raw = typeof el.innerText === "string" ? el.innerText : el.textContent;
    return norm(raw);
  }

  // <label for> / label[control] 反查（control 覆盖 for 关联与包裹两种
  // 形态——包裹关联目标可无 id，不能按 id 短路）
  function findLabel(el) {
    var labels = document.querySelectorAll("label");
    for (var i = 0; i < labels.length; i++) {
      var lb = labels[i];
      if ((lb.htmlFor && lb.htmlFor === el.id) || lb.control === el) { return lb; }
    }
    return null;
  }

  function cssPath(el) {
    var segs = [];
    var node = el;
    while (node && node.nodeType === 1) {
      if (node === document.body) { segs.unshift("body"); break; }
      var tag = node.tagName.toLowerCase();
      if (node === document.documentElement) { segs.unshift(tag); break; }
      var idx = 1;
      for (var sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) { idx++; }
      segs.unshift(tag + ":nth-child(" + idx + ")");
      node = node.parentElement;
    }
    return segs.join(" > ");
  }

  function cssHint(el) {
    if (el.id) {
      try {
        if (document.querySelectorAll("#" + CSS.escape(el.id)).length === 1) {
          return { by: "css", selector: "#" + el.id };
        }
      } catch (e) { /* CSS.escape 不可用时走 path */ }
    }
    return { by: "css", selector: cssPath(el) };
  }

  // 语义定位链（R16 优先级）：testId → role+name（aria-label → label 反查
  // → innerText 截 80）→ placeholder → label → text → css；产物裁 4 级
  function computeChain(el) {
    var hints = [];
    if (!el || el.nodeType !== 1) { return hints; }
    var testId = norm(el.getAttribute("data-testid"));
    if (testId) { hints.push({ by: "testId", id: testId }); }
    var role = getRoleOf(el);
    var label = findLabel(el);
    var labelText = label ? norm(textOf(label)).slice(0, NAME_MAX) : "";
    if (role) {
      var name = norm(el.getAttribute("aria-label")) || labelText || textOf(el);
      if (name) {
        hints.push({ by: "role", role: role, name: name.slice(0, NAME_MAX) });
      } else {
        hints.push({ by: "role", role: role });
      }
    }
    var placeholder = norm(el.getAttribute("placeholder")).slice(0, NAME_MAX);
    if (placeholder) { hints.push({ by: "placeholder", text: placeholder }); }
    if (labelText) { hints.push({ by: "label", label: labelText }); }
    var text = textOf(el).slice(0, NAME_MAX);
    if (text) { hints.push({ by: "text", text: text }); }
    hints.push(cssHint(el));
    return hints.slice(0, 4);
  }

  function elementOf(ev) {
    var t = ev.target;
    if (t && t.nodeType === 1) { return t; }
    return t && t.parentElement ? t.parentElement : null;
  }

  function valueOf(el) {
    return typeof el.value === "string" ? el.value : "";
  }

  // input 的 type 属性（小写）；非 input 元素返回空串
  function inputType(el) {
    if (el.tagName.toLowerCase() !== "input") { return ""; }
    return (el.getAttribute("type") || "").toLowerCase();
  }

  // 勾选框 / 单选框（规则 8）：勾选态由 change 分流的 toggle 载荷代表
  function isCheckInput(el) {
    var type = inputType(el);
    return type === "checkbox" || type === "radio";
  }

  // 文件输入（规则 12）：所选文件由 change 分流的 filechange 载荷代表
  function isFileInput(el) {
    return inputType(el) === "file";
  }

  // 上抛形态自成一体的输入（勾选框 / 单选框 / 文件输入——修 D4）：自身的
  // click / input 与其上的 dblclick 不上抛，动作只经 change 分流上抛
  function specialInput(el) {
    return isCheckInput(el) || isFileInput(el);
  }

  // File.name 列表——录制器不读本机文件内容（规则 12：重放时内容留空作占位）
  function fileNamesOf(el) {
    var files = el.files;
    var names = [];
    if (!files) { return names; }
    for (var i = 0; i < files.length; i++) { names.push(files[i].name); }
    return names;
  }

  // 主 frame 守卫（修 D5）：window.top === window；跨源下比较抛错则按非主
  // frame 处理
  function isTop() {
    try { return window.top === window; }
    catch (e) { return false; }
  }

  // 同源 <a href> 判定（P-4：链接判定职责脚本侧）；javascript: 等伪协议
  // URL 的 origin 为 "null"，天然不同源 → 走 click 分支
  function sameOriginLink(el) {
    if (!el || !el.closest) { return null; }
    var a = el.closest("a[href]");
    if (!a) { return null; }
    try {
      if (new URL(a.href).origin === window.location.origin) { return a; }
    } catch (e) { /* 异常 href 视作不可导航 */ }
    return null;
  }

  function exitPick() {
    pickMode = null;
    if (hovered && hovered.classList) { hovered.classList.remove("__tianshu-rec-hover"); }
    hovered = null;
    if (overlay) { overlay.style.display = "none"; }
  }

  function pick(mode) {
    pickMode = mode;
    if (overlay) { overlay.style.display = "block"; }
  }

  function hintLabel(hint) {
    if (!hint) { return ""; }
    if (hint.by === "testId") { return "testId=" + hint.id; }
    if (hint.by === "role") { return hint.name ? hint.role + " " + hint.name : hint.role; }
    if (hint.by === "text") { return "text " + hint.text; }
    if (hint.by === "label") { return "label " + hint.label; }
    if (hint.by === "placeholder") { return "placeholder " + hint.text; }
    return hint.selector || "";
  }

  function highlight(el, ev) {
    if (hovered && hovered !== el && hovered.classList) {
      hovered.classList.remove("__tianshu-rec-hover");
    }
    hovered = el;
    if (!el) { return; }
    if (el.classList) { el.classList.add("__tianshu-rec-hover"); }
    if (overlay) {
      overlay.textContent = hintLabel(computeChain(el)[0]);
      var x = ev && typeof ev.pageX === "number" ? ev.pageX : 0;
      var y = ev && typeof ev.pageY === "number" ? ev.pageY : 0;
      overlay.style.left = (x + 14) + "px";
      overlay.style.top = (y + 14) + "px";
    }
  }

  // 拾取态的 click：掐断页面自身的处理，上抛拾取要素后退出拾取态
  function handlePickClick(ev) {
    var el = elementOf(ev);
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    emit({
      type: "pick",
      mode: pickMode,
      chain: computeChain(el),
      text: textOf(el).slice(0, NAME_MAX),
      value: valueOf(el),
      ts: now(),
    });
    exitPick();
  }

  function handleClick(ev) {
    var el = elementOf(ev);
    if (!el) { return; }
    if (pickMode) { handlePickClick(ev); return; }
    if (specialInput(el)) { return; }
    var a = isTop() ? sameOriginLink(el) : null;
    if (a) {
      emit({ type: "navigate", url: a.href, ts: now() });
      return;
    }
    emitChainEvent("click", ev);
  }

  function handleInput(ev) {
    var el = elementOf(ev);
    if (!el) { return; }
    if (specialInput(el)) { return; }
    var value = typeof el.value === "string" ? el.value : textOf(el);
    emit({ type: "input", chain: computeChain(el), value: value, ts: now() });
  }

  // change 按元素类型分流（规则 8 / 12）：勾选框 / 单选框 → toggle（checked
  // 定动作）、文件输入 → filechange（只带文件名）、其余照旧 → change
  function handleChange(ev) {
    var el = elementOf(ev);
    if (!el) { return; }
    if (isCheckInput(el)) {
      emit({ type: "toggle", chain: computeChain(el), checked: !!el.checked, ts: now() });
      return;
    }
    if (isFileInput(el)) {
      emit({ type: "filechange", chain: computeChain(el), files: fileNamesOf(el), ts: now() });
      return;
    }
    emit({ type: "change", chain: computeChain(el), value: valueOf(el), ts: now() });
  }

  function handleKeydown(ev) {
    if (ev.key !== "Enter") { return; }
    var el = elementOf(ev);
    if (!el) { return; }
    emit({ type: "keydown", chain: computeChain(el), key: "Enter", ts: now() });
  }

  // 带定位链事件的统一上抛：{ type, chain, ts }（click 与 dblclick /
  // contextmenu / dragstart / drop 同形）
  function emitChainEvent(type, ev) {
    var el = elementOf(ev);
    if (!el) { return; }
    emit({ type: type, chain: computeChain(el), ts: now() });
  }

  // 双击：落在勾选框 / 单选框 / 文件输入上不上抛（勾选态已由 toggle 代表）
  function handleDblclick(ev) {
    var el = elementOf(ev);
    if (!el) { return; }
    if (specialInput(el)) { return; }
    emitChainEvent("dblclick", ev);
  }

  // 与 dblclick 同形、无需单独处理的三种带链事件（规则 10 / 11）——查表直通
  var CHAIN_EVENT_TYPES = { contextmenu: true, dragstart: true, drop: true };

  // 测试钩子：jsdom 派发事件 isTrusted=false，经此绕过信任门直达分派核
  // （生产无消费者，字符串内代码不可树摇，零成本）
  function dispatchForTest(ev) {
    if (ev.type === "click") { handleClick(ev); }
    else if (ev.type === "input") { handleInput(ev); }
    else if (ev.type === "change") { handleChange(ev); }
    else if (ev.type === "keydown") { handleKeydown(ev); }
    else if (ev.type === "dblclick") { handleDblclick(ev); }
    else if (CHAIN_EVENT_TYPES[ev.type]) { emitChainEvent(ev.type, ev); }
    else if (ev.type === "dragend") { emit({ type: "dragend", ts: now() }); }
  }

  var CAPTURED_TYPES = ["click", "input", "change", "keydown", "dblclick", "contextmenu", "dragstart", "drop", "dragend"];
  for (var i = 0; i < CAPTURED_TYPES.length; i++) {
    document.addEventListener(
      CAPTURED_TYPES[i],
      function (ev) { if (ev.isTrusted) { dispatchForTest(ev); } },
      true,
    );
  }

  // 拾取态 hover 高亮 + overlay 跟随（mousemove 非录制事件，不做信任门）
  document.addEventListener("mousemove", function (ev) {
    if (!pickMode) { return; }
    var el = elementOf(ev);
    if (el) { highlight(el, ev); }
  }, true);

  // 导航检测：pagehide 即时比对 + 300ms 轮询兜底（脚本启动即开——SPA
  // pushState/replaceState 不触发 pagehide，全靠轮询）
  var lastUrl = window.location.href;
  function checkUrl() {
    var url = window.location.href;
    if (url !== lastUrl) {
      lastUrl = url;
      emit({ type: "navigate", url: url, ts: now() });
    }
  }
  window.setInterval(checkUrl, POLL_MS);
  window.addEventListener("pagehide", checkUrl);

  // UI：样式（head 可用即注入）+ 录制指示条与拾取 overlay（body 未就绪
  // 时等 DOMContentLoaded——addInitScript 在 document start 求值）
  function mountUi() {
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", mountUi);
      return;
    }
    if (!document.getElementById("__tianshu-rec-style")) {
      var style = document.createElement("style");
      style.id = "__tianshu-rec-style";
      style.textContent =
        "#__tianshu-rec-bar{position: fixed;top: 0;left: 0;right: 0;" +
        "height: 24px;display: flex;align-items: center;justify-content: center;" +
        "background: rgba(15,23,42,0.92);color: #ffffff;" +
        "font: 12px/1 sans-serif;letter-spacing: 0.04em;pointer-events: none;" +
        "z-index: 2147483647}" +
        ".__tianshu-rec-hover{outline: 2px solid #3b82f6}" +
        "#__tianshu-rec-overlay{position: absolute;display: none;max-width: 480px;" +
        "overflow: hidden;text-overflow: ellipsis;white-space: nowrap;" +
        "background: #1e293b;color: #ffffff;font: 12px/1.4 monospace;" +
        "padding: 3px 8px;border-radius: 4px;pointer-events: none;" +
        "z-index: 2147483647}";
      (document.head || document.documentElement).appendChild(style);
    }
    if (!document.getElementById("__tianshu-rec-bar")) {
      var bar = document.createElement("div");
      bar.id = "__tianshu-rec-bar";
      bar.textContent = "录制中 · Recording";
      document.body.appendChild(bar);
    }
    if (!document.getElementById("__tianshu-rec-overlay")) {
      overlay = document.createElement("div");
      overlay.id = "__tianshu-rec-overlay";
      overlay.style.display = "none";
      document.body.appendChild(overlay);
    }
  }
  mountUi();

  window.__tianshuRec = {
    __installed: true,
    pick: pick,
    pickCancel: exitPick,
    computeChain: computeChain,
    __events: events,
  };
  // 测试钩子预置门（第三批 spec §3-4）：仅测试环境预置页面哨兵
  // window.__TIANSHU_UITEST_TEST__ 时挂 __emitForTest——生产页面不暴露
  //（宿主不受影响：受信事件分派走上方局部闭包，不经命名空间）
  if (window.__TIANSHU_UITEST_TEST__) {
    window.__tianshuRec.__emitForTest = dispatchForTest;
  }
})();
`;
