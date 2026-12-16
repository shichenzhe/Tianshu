// tests/uitest/capture-script.test.ts
/**
 * capture-script 注入脚本单测（第二批 Task 2，spec R16/R17 前置）：
 * 脚本为字符串常量——`new Function("window", "document", CAPTURE_SCRIPT)`
 * 在 jsdom 求值驱动（host 装配等价：exposeBinding 先注入 send 函数，
 * addInitScript 后注入脚本本体——boot() 以 window.__tianshuRec 预置 mock
 * send 模拟之）。
 * - TAG_ROLE_MAP / getRoleOf：表驱动 + ARIA 属性优先 + input type 变体；
 * - computeChain：各优先级例（testId / role+name 三源 / 裸 role /
 *   placeholder / label / text / css #id 唯一 / css :nth-child path /
 *   产物裁 4 级）——name 截 80 字；
 * - 事件捕获：click/input/change/keydown(Enter) 载荷形态、isTrusted 信任门
 *   （jsdom 真实派发被拦，经 __emitForTest 钩子绕过）、无 send 时事件缓存；
 * - 链接 P-4 裁定：`<a href>` 同源 click 只发 navigate 不发 click（跨域 /
 *   javascript: 伪协议仍 click）；PA 批 5 修 D5：该判定带主 frame 守卫——
 *   子 frame 里点同源链接照常发 click；主 frame 同源链接上的 dblclick 同样
 *   不上抛（PA 批 5 终审修复），子 frame 的链接双击照常上抛 dblclick；
 * - PA 批 5 载荷分流（规则 8 / 12）：勾选框 / 单选框 / 文件输入自身的
 *   click 与 input 不上抛，change 分流 toggle（checked）/ filechange
 *   （只带 File.name 数组，不读内容）、只有 `<select>` 上抛 change、其余
 *   元素的 change 与 `<select>` 的 input 不上抛（PA 批 5 补充修复）；点勾
 *   选框的 label 时 label 的 click 照常上抛；
 * - PA 批 5 新事件：dblclick / contextmenu / dragstart / drop 上抛
 *   { type, chain, ts }、dragend 不带 chain、特殊输入上的 dblclick 不上抛、
 *   CAPTURED_TYPES 扩到九种；
 * - 导航检测：setInterval(300ms) 轮询 location.href（pushState 驱动）+
 *   pagehide 即时比对；
 * - 拾取模式：pick 拦截（preventDefault + stopPropagation +
 *   stopImmediatePropagation）并发 pick 结果、pickCancel 退出、mousemove
 *   高亮 + overlay 显示 chain 首 hint 文本；
 * - 指示条与样式注入；防重入（二次求值幂等）。
 */
// @vitest-environment jsdom
import type { LocatorChain } from "@tianshu/core/uitest/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CAPTURE_SCRIPT,
  getRoleOf,
  TAG_ROLE_MAP,
} from "../../electron/domains/ai/uitest/recorder/capture-script";

/** 脚本挂载的 window.__tianshuRec 命名空间（测试消费面） */
interface RecNamespace {
  pick: (mode: string) => void;
  pickCancel: () => void;
  computeChain: (el: Element) => LocatorChain;
  __emitForTest: (ev: Event) => void;
  __events: Array<Record<string, unknown>>;
  __installed: boolean;
}

const STYLE_ID = "__tianshu-rec-style";
const BAR_ID = "__tianshu-rec-bar";
const OVERLAY_ID = "__tianshu-rec-overlay";
const HOVER_CLASS = "__tianshu-rec-hover";

function windowObj(): Record<string, unknown> {
  return window as unknown as Record<string, unknown>;
}

/** 求值脚本（host 装配等价：send 已由 exposeBinding 预置时先捕获再替换；
 * 先清残留命名空间，支持单测内重挂 DOM 后二次 boot） */
function boot(opts?: { send?: (event: unknown) => void }): RecNamespace {
  const w = windowObj();
  delete w.__tianshuRec;
  if (opts?.send) w.__tianshuRec = opts.send;
  new Function("window", "document", CAPTURE_SCRIPT)(window, document);
  return w.__tianshuRec as RecNamespace;
}

/** 真实派发（置 target，isTrusted=false 被信任门拦下）后返回事件对象 */
function dispatched(el: Element, ev: Event): Event {
  el.dispatchEvent(ev);
  return ev;
}

function clickEvent(): MouseEvent {
  return new MouseEvent("click", { bubbles: true, cancelable: true });
}

/** 真实事件经测试钩子上抛（派发置 target，信任门由 __emitForTest 绕过） */
function emitClick(ns: RecNamespace, el: Element): void {
  ns.__emitForTest(dispatched(el, clickEvent()));
}

/** click 经测试钩子投递、只置 target 不真实派发：勾选框 / 单选框（含点
 * label 时转发到控件的那一声）的 click 一经真实派发，jsdom 的激活行为就
 * 勾选控件并派出 isTrusted=true 的 input / change（受信事件走信任门进
 * 分派核），派生事件不属于用例要验的单事件处理——特殊输入一组一律用它 */
function clickViaHook(ns: RecNamespace, el: Element): void {
  const ev = clickEvent();
  Object.defineProperty(ev, "target", { value: el });
  ns.__emitForTest(ev);
}

/** 拦截调用记录桩事件（jsdom 的 isTrusted 为不可重定义自有属性，无法
 * 伪造成受信任事件——以桩直录 preventDefault/stopPropagation/
 * stopImmediatePropagation 三调用断言拦截语义） */
function stubClick(el: Element, calls: string[]): Event {
  return {
    type: "click",
    target: el,
    preventDefault() {
      calls.push("preventDefault");
    },
    stopPropagation() {
      calls.push("stopPropagation");
    },
    stopImmediatePropagation() {
      calls.push("stopImmediatePropagation");
    },
  } as unknown as Event;
}

function mountBody(html: string): void {
  document.body.innerHTML = html;
}

beforeEach(() => {
  vi.useFakeTimers();
  // 测试钩子预置门（第三批 spec §3-4）：哨兵预置后 __emitForTest 才挂
  //（负例用例内自行 delete）
  windowObj().__TIANSHU_UITEST_TEST__ = true;
  mountBody("");
  for (const id of [STYLE_ID, BAR_ID, OVERLAY_ID]) {
    document.getElementById(id)?.remove();
  }
  delete windowObj().__tianshuRec;
});

afterEach(() => {
  window.history.pushState(null, "", "/");
  vi.useRealTimers();
});

describe("TAG_ROLE_MAP / getRoleOf（导出纯面）", () => {
  it("表驱动：常见 tagName → ARIA role，条目 ≥ 15", () => {
    expect(TAG_ROLE_MAP["a"]).toBe("link");
    expect(TAG_ROLE_MAP["button"]).toBe("button");
    expect(TAG_ROLE_MAP["input"]).toBe("textbox");
    expect(TAG_ROLE_MAP["input@checkbox"]).toBe("checkbox");
    expect(TAG_ROLE_MAP["input@radio"]).toBe("radio");
    expect(TAG_ROLE_MAP["textarea"]).toBe("textbox");
    expect(TAG_ROLE_MAP["select"]).toBe("combobox");
    expect(Object.keys(TAG_ROLE_MAP).length).toBeGreaterThanOrEqual(15);
  });

  it("ARIA role 属性优先于 tag 表（含空白修剪）", () => {
    const el = document.createElement("div");
    el.setAttribute("role", " switch ");
    expect(getRoleOf(el)).toBe("switch");
  });

  it("tag 查表：a → link、textarea → textbox", () => {
    expect(getRoleOf(document.createElement("a"))).toBe("link");
    expect(getRoleOf(document.createElement("textarea"))).toBe("textbox");
  });

  it("input type 变体：checkbox/radio/submit；缺省与未登记变体回退 textbox", () => {
    const mk = (type?: string) => {
      const el = document.createElement("input");
      if (type) el.setAttribute("type", type);
      return el;
    };
    expect(getRoleOf(mk("checkbox"))).toBe("checkbox");
    expect(getRoleOf(mk("radio"))).toBe("radio");
    expect(getRoleOf(mk("submit"))).toBe("button");
    expect(getRoleOf(mk())).toBe("textbox");
    expect(getRoleOf(mk("email"))).toBe("textbox");
  });

  it("未知元素与空 role 属性 → null", () => {
    expect(getRoleOf(document.createElement("span"))).toBeNull();
    const empty = document.createElement("span");
    empty.setAttribute("role", "");
    expect(getRoleOf(empty)).toBeNull();
  });
});

describe("computeChain（脚本命名空间，jsdom 求值）", () => {
  const bys = (chain: LocatorChain) => chain.map((h) => h.by);

  it("命名空间形状：pick/pickCancel/computeChain/__emitForTest 均为函数", () => {
    mountBody("<button>ok</button>");
    const ns = boot();
    expect(typeof ns.pick).toBe("function");
    expect(typeof ns.pickCancel).toBe("function");
    expect(typeof ns.computeChain).toBe("function");
    expect(typeof ns.__emitForTest).toBe("function");
    expect(ns.__installed).toBe(true);
  });

  it("测试钩子预置门（第三批 spec §3-4）：无哨兵 __TIANSHU_UITEST_TEST__ → __emitForTest 不挂（生产页面零暴露），其余面照常", () => {
    mountBody("<button>ok</button>");
    delete windowObj().__TIANSHU_UITEST_TEST__;
    const ns = boot();
    expect("__emitForTest" in ns).toBe(false);
    expect(typeof ns.pick).toBe("function");
    expect(typeof ns.pickCancel).toBe("function");
    expect(typeof ns.computeChain).toBe("function");
    expect(ns.__installed).toBe(true);
  });

  it("优先级 1：[data-testid] 非空 → testId hint 居首", () => {
    mountBody('<button data-testid="save">保存</button>');
    const ns = boot();
    const chain = ns.computeChain(document.querySelector("button")!);
    expect(bys(chain)).toEqual(["testId", "role", "text", "css"]);
    expect(chain[0]).toEqual({ by: "testId", id: "save" });
  });

  it("优先级 2：role 属性 + aria-label 名（无 tag 表命中亦可）", () => {
    mountBody('<div role="button" aria-label="保存">x</div>');
    const ns = boot();
    const chain = ns.computeChain(document.querySelector("div")!);
    expect(bys(chain)).toEqual(["role", "text", "css"]);
    expect(chain[0]).toEqual({ by: "role", role: "button", name: "保存" });
  });

  it("优先级 2：tag 表 role + label[for] 反查名", () => {
    mountBody('<label for="city">城市</label><input id="city" />');
    const ns = boot();
    const chain = ns.computeChain(document.querySelector("input")!);
    expect(chain[0]).toEqual({ by: "role", role: "textbox", name: "城市" });
  });

  it("优先级 2：label[control] 反查名（包裹 label）", () => {
    mountBody('<label>关键字<input id="kw" /></label>');
    const ns = boot();
    const chain = ns.computeChain(document.querySelector("input")!);
    expect(chain[0]).toEqual({ by: "role", role: "textbox", name: "关键字" });
  });

  it("优先级 2：name 兜底 innerText 且截 80 字；name 空 → 裸 role（无 name 键）", () => {
    mountBody(
      `<button>${"长".repeat(120)}</button><button id="bare"></button>`,
    );
    const ns = boot();
    const [longBtn, bareBtn] = document.querySelectorAll("button");
    const longChain = ns.computeChain(longBtn);
    expect(longChain[0]).toEqual({
      by: "role",
      role: "button",
      name: "长".repeat(80),
    });
    expect(longChain[1]).toEqual({ by: "text", text: "长".repeat(80) });
    const bareChain = ns.computeChain(bareBtn);
    expect(bys(bareChain)).toEqual(["role", "css"]);
    expect(bareChain[0]).toEqual({ by: "role", role: "button" });
  });

  it("优先级 3：placeholder 属性非空 → placeholder hint（居裸 role 之后）", () => {
    mountBody('<input placeholder="搜索关键词" />');
    const ns = boot();
    const chain = ns.computeChain(document.querySelector("input")!);
    expect(bys(chain)).toEqual(["role", "placeholder", "css"]);
    expect(chain[1]).toEqual({ by: "placeholder", text: "搜索关键词" });
  });

  it("优先级 4：无 role 元素的 label 关联文本 → label hint", () => {
    mountBody('<label for="hint">提示</label><span id="hint">内容</span>');
    const ns = boot();
    const chain = ns.computeChain(document.querySelector("span")!);
    expect(bys(chain)).toEqual(["label", "text", "css"]);
    expect(chain[0]).toEqual({ by: "label", label: "提示" });
  });

  it("优先级 5：非空 innerText → text hint 居首（无 role/testId 元素）", () => {
    mountBody("<span>你好世界</span>");
    const ns = boot();
    const chain = ns.computeChain(document.querySelector("span")!);
    expect(bys(chain)).toEqual(["text", "css"]);
    expect(chain[0]).toEqual({ by: "text", text: "你好世界" });
  });

  it("优先级 6：id 唯一 → #id；id 重复 → 逐级 :nth-child path", () => {
    mountBody('<div id="solo"></div>');
    const ns = boot();
    expect(ns.computeChain(document.querySelector("#solo")!)).toEqual([
      { by: "css", selector: "#solo" },
    ]);
    mountBody('<div id="dup"></div><div id="dup"></div>');
    const ns2 = boot();
    expect(ns2.computeChain(document.querySelector("#dup")!)).toEqual([
      { by: "css", selector: "body > div:nth-child(1)" },
    ]);
  });

  it("产物裁至多 4 级：testId/role/placeholder/label 之外 css 兜底被裁", () => {
    mountBody(
      '<input id="cap1" data-testid="cap-tid" aria-label="名字" placeholder="输入名"/>' +
        '<label for="cap1">名字标签</label>',
    );
    const ns = boot();
    const chain = ns.computeChain(document.querySelector("input")!);
    expect(bys(chain)).toEqual(["testId", "role", "placeholder", "label"]);
    expect(chain[0]).toEqual({ by: "testId", id: "cap-tid" });
    expect(chain[1]).toEqual({ by: "role", role: "textbox", name: "名字" });
  });
});

describe("事件捕获（send 通道）", () => {
  it("click：send 收到 { type, chain, ts }，chain 与 computeChain 一致", () => {
    mountBody('<button data-testid="b1">提交</button>');
    const send = vi.fn();
    const ns = boot({ send });
    const btn = document.querySelector("button")!;
    ns.__emitForTest(dispatched(btn, clickEvent()));
    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.type).toBe("click");
    expect(payload.chain).toEqual(ns.computeChain(btn));
    expect(typeof payload.ts).toBe("number");
  });

  it("isTrusted 信任门：真实派发（isTrusted=false）不产事件", () => {
    mountBody('<button id="gb">go</button>');
    const send = vi.fn();
    const ns = boot({ send });
    let seen = 0;
    document.addEventListener("click", () => seen++, true);
    document.getElementById("gb")!.dispatchEvent(clickEvent());
    expect(seen).toBe(1); // 事件确实到达 document 捕获监听
    expect(send).not.toHaveBeenCalled();
    expect(ns.__events).toHaveLength(0);
  });

  it("input / change：带 value 的载荷形态", () => {
    mountBody('<input id="q" placeholder="搜索" />');
    const send = vi.fn();
    const ns = boot({ send });
    const input = document.querySelector("input")!;
    (input as HTMLInputElement).value = "hello";
    ns.__emitForTest(dispatched(input, new Event("input", { bubbles: true })));
    const inputPayload = send.mock.calls[0][0] as Record<string, unknown>;
    expect(inputPayload.type).toBe("input");
    expect(inputPayload.value).toBe("hello");
    expect(inputPayload.chain).toEqual(ns.computeChain(input));

    mountBody(
      '<select id="s"><option value="a">A</option><option value="b">B</option></select>',
    );
    const send2 = vi.fn();
    const ns2 = boot({ send: send2 });
    const select = document.querySelector("select")!;
    (select as HTMLSelectElement).value = "b";
    ns2.__emitForTest(
      dispatched(select, new Event("change", { bubbles: true })),
    );
    const changePayload = send2.mock.calls[0][0] as Record<string, unknown>;
    expect(changePayload.type).toBe("change");
    expect(changePayload.value).toBe("b");
    expect(changePayload.chain).toEqual(ns2.computeChain(select));
  });

  it("keydown：只上抛 Enter，其他键不发", () => {
    mountBody('<input id="q2" />');
    const send = vi.fn();
    const ns = boot({ send });
    const input = document.querySelector("input")!;
    ns.__emitForTest(
      dispatched(
        input,
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );
    ns.__emitForTest(
      dispatched(
        input,
        new KeyboardEvent("keydown", { key: "a", bubbles: true }),
      ),
    );
    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.type).toBe("keydown");
    expect(payload.key).toBe("Enter");
  });

  it("无 send（jsdom 求值环境）时事件缓存在 __events 数组供断言", () => {
    mountBody("<button>缓存</button>");
    const ns = boot();
    ns.__emitForTest(
      dispatched(document.querySelector("button")!, clickEvent()),
    );
    expect(ns.__events).toHaveLength(1);
    expect((ns.__events[0] as { type: string }).type).toBe("click");
  });
});

describe("链接同源裁定（P-4）", () => {
  it("同源 <a href> click 只发 navigate 不发 click", () => {
    mountBody('<a href="/next">下一步</a>');
    const send = vi.fn();
    const ns = boot({ send });
    ns.__emitForTest(dispatched(document.querySelector("a")!, clickEvent()));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      type: "navigate",
      url: "http://localhost:3000/next",
    });
  });

  it("同源 <a href> 上的 dblclick 不上抛（PA 批 5 终审修复 ★A-I1：双击的后两声落在导航提交前的旧文档，链接已由 navigate 代表，否则产物多出一步 act dblclick）", () => {
    mountBody('<a href="/next">下一步</a>');
    const send = vi.fn();
    const ns = boot({ send });
    ns.__emitForTest(
      dispatched(
        document.querySelector("a")!,
        new MouseEvent("dblclick", { bubbles: true }),
      ),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it("跨域链接与 javascript: 伪协议链接仍发 click（无 navigate）", () => {
    mountBody(
      '<a id="ext" href="https://other.example.com/x">外部</a>' +
        '<a id="js" href="javascript:void(0)">伪协议</a>',
    );
    const send = vi.fn();
    const ns = boot({ send });
    ns.__emitForTest(dispatched(document.getElementById("ext")!, clickEvent()));
    ns.__emitForTest(dispatched(document.getElementById("js")!, clickEvent()));
    expect(send).toHaveBeenCalledTimes(2);
    for (const call of send.mock.calls) {
      expect((call[0] as { type: string }).type).toBe("click");
    }
  });
});

describe("子 frame 的链接（PA 批 5 修 D5）", () => {
  /** 起一个已装好脚本的子 frame（about:blank——与主 frame 同源，是主 frame
   *  守卫的判别性夹具：不加守卫时脚本发 navigate）并写入 body */
  function bootChildFrame(html: string): {
    ns: RecNamespace;
    send: ReturnType<typeof vi.fn>;
    childWin: Window & typeof globalThis;
    childDoc: Document;
  } {
    const send = vi.fn();
    const iframe = document.createElement("iframe");
    document.body.appendChild(iframe);
    const childWin = iframe.contentWindow! as Window & typeof globalThis;
    const child = childWin as unknown as Record<string, unknown>;
    const childDoc = iframe.contentDocument!;
    child.__tianshuRec = send;
    child.__TIANSHU_UITEST_TEST__ = true;
    new Function("window", "document", CAPTURE_SCRIPT)(child, childDoc);
    childDoc.body.innerHTML = html;
    return { ns: child.__tianshuRec as RecNamespace, send, childWin, childDoc };
  }

  it("子 frame 里点同源链接发 click 不发 navigate（主 frame 守卫）", () => {
    const { ns, send, childWin, childDoc } = bootChildFrame(
      '<a id="n" href="about:blank">子框链接</a>',
    );
    const link = childDoc.getElementById("n")!;
    ns.__emitForTest(
      dispatched(link, new childWin.MouseEvent("click", { bubbles: true })),
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({
      type: "click",
      chain: ns.computeChain(link),
      ts: expect.any(Number),
    });
  });

  it("子 frame 里双击同源链接照常上抛 dblclick（守卫只在主 frame——框内双击导航由 click 步在重放时带出）", () => {
    const { ns, send, childWin, childDoc } = bootChildFrame(
      '<a id="n" href="about:blank">子框链接</a>',
    );
    const link = childDoc.getElementById("n")!;
    ns.__emitForTest(
      dispatched(link, new childWin.MouseEvent("dblclick", { bubbles: true })),
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({
      type: "dblclick",
      chain: ns.computeChain(link),
      ts: expect.any(Number),
    });
  });
});

describe("勾选框 / 单选框 / 文件输入（PA 批 5 规则 8 / 12）", () => {
  const types = (send: ReturnType<typeof vi.fn>) =>
    send.mock.calls.map((c) => (c[0] as { type: string }).type);

  it("勾选框：自身 click 与 input 不上抛；change 上抛 toggle（checked 真，再点一次假）", () => {
    mountBody('<input id="cb" type="checkbox" />');
    const send = vi.fn();
    const ns = boot({ send });
    const cb = document.getElementById("cb") as HTMLInputElement;
    clickViaHook(ns, cb);
    ns.__emitForTest(dispatched(cb, new Event("input", { bubbles: true })));
    cb.checked = true;
    ns.__emitForTest(dispatched(cb, new Event("change", { bubbles: true })));
    cb.checked = false;
    ns.__emitForTest(dispatched(cb, new Event("change", { bubbles: true })));
    expect(types(send)).toEqual(["toggle", "toggle"]);
    expect(send.mock.calls[0][0]).toEqual({
      type: "toggle",
      chain: ns.computeChain(cb),
      checked: true,
      ts: expect.any(Number),
    });
    expect(send.mock.calls[1][0]).toEqual({
      type: "toggle",
      chain: ns.computeChain(cb),
      checked: false,
      ts: expect.any(Number),
    });
  });

  it("点勾选框的 label：label 的 click 照常上抛，勾选框自身的不上抛", () => {
    mountBody(
      '<label for="cb" id="lbl">同意</label><input id="cb" type="checkbox" />',
    );
    const send = vi.fn();
    const ns = boot({ send });
    clickViaHook(ns, document.getElementById("lbl")!);
    clickViaHook(ns, document.getElementById("cb")!);
    expect(types(send)).toEqual(["click"]);
    expect((send.mock.calls[0][0] as { chain: LocatorChain }).chain).toEqual(
      ns.computeChain(document.getElementById("lbl")!),
    );
  });

  it("单选框：自身 click 与 input 不上抛；change 上抛 toggle", () => {
    mountBody('<input id="rd" type="radio" name="ok" />');
    const send = vi.fn();
    const ns = boot({ send });
    const radio = document.getElementById("rd") as HTMLInputElement;
    clickViaHook(ns, radio);
    ns.__emitForTest(dispatched(radio, new Event("input", { bubbles: true })));
    radio.checked = true;
    ns.__emitForTest(dispatched(radio, new Event("change", { bubbles: true })));
    expect(types(send)).toEqual(["toggle"]);
    expect(send.mock.calls[0][0]).toEqual({
      type: "toggle",
      chain: ns.computeChain(radio),
      checked: true,
      ts: expect.any(Number),
    });
  });

  it("文件输入：自身 click 与 input 不上抛；change 上抛 filechange（只带文件名，不读内容）", () => {
    mountBody('<input id="up" type="file" />');
    const send = vi.fn();
    const ns = boot({ send });
    const input = document.getElementById("up") as HTMLInputElement;
    Object.defineProperty(input, "files", {
      value: [{ name: "a.txt" }, { name: "b.csv" }],
    });
    clickViaHook(ns, input);
    ns.__emitForTest(dispatched(input, new Event("input", { bubbles: true })));
    ns.__emitForTest(dispatched(input, new Event("change", { bubbles: true })));
    expect(types(send)).toEqual(["filechange"]);
    const payload = send.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual([
      "chain",
      "files",
      "ts",
      "type",
    ]);
    expect(payload.files).toEqual(["a.txt", "b.csv"]);
    expect(payload.chain).toEqual(ns.computeChain(input));
  });

  it("文件输入的 files 为 null（fileNamesOf 的守卫）：change 照常上抛 filechange，files 是空数组、不抛", () => {
    mountBody('<input id="up" type="file" />');
    const send = vi.fn();
    const ns = boot({ send });
    const input = document.getElementById("up") as HTMLInputElement;
    Object.defineProperty(input, "files", { value: null });
    ns.__emitForTest(dispatched(input, new Event("change", { bubbles: true })));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({
      type: "filechange",
      chain: ns.computeChain(input),
      files: [],
      ts: expect.any(Number),
    });
  });
});

describe("change 只对 select 上抛（PA 批 5 补充修复，清偿台账 P2-13）", () => {
  const types = (send: ReturnType<typeof vi.fn>) =>
    send.mock.calls.map((c) => (c[0] as { type: string }).type);

  it.each([
    ["文本输入", '<input id="t" />'],
    ["textarea", '<textarea id="t"></textarea>'],
    ["数字输入", '<input id="t" type="number" />'],
  ])("%s：input 上抛、change 不上抛（失焦不多录）", (_label, html) => {
    mountBody(html);
    const send = vi.fn();
    const ns = boot({ send });
    const el = document.getElementById("t") as HTMLInputElement;
    el.value = "7";
    ns.__emitForTest(dispatched(el, new Event("input", { bubbles: true })));
    ns.__emitForTest(dispatched(el, new Event("change", { bubbles: true })));
    expect(types(send)).toEqual(["input"]);
  });

  it("select：input 不上抛；change 上抛恰一条 { type: change, chain, value, ts }", () => {
    mountBody(
      '<select id="s"><option value="a">A</option><option value="b">B</option></select>',
    );
    const send = vi.fn();
    const ns = boot({ send });
    const select = document.getElementById("s") as HTMLSelectElement;
    select.value = "b";
    ns.__emitForTest(dispatched(select, new Event("input", { bubbles: true })));
    ns.__emitForTest(
      dispatched(select, new Event("change", { bubbles: true })),
    );
    expect(types(send)).toEqual(["change"]);
    expect(send.mock.calls[0][0]).toEqual({
      type: "change",
      chain: ns.computeChain(select),
      value: "b",
      ts: expect.any(Number),
    });
  });

  it("select 自身的 click 照常上抛（select 不并入「自成一体的输入」）", () => {
    mountBody('<select id="s"><option value="a">A</option></select>');
    const send = vi.fn();
    const ns = boot({ send });
    clickViaHook(ns, document.getElementById("s")!);
    expect(types(send)).toEqual(["click"]);
  });
});

describe("新事件：dblclick / contextmenu / 拖放（PA 批 5 规则 9–11）", () => {
  it("dblclick / contextmenu / dragstart / drop 上抛对应事件（chain = computeChain(el)）", () => {
    mountBody('<button id="evt">确定</button>');
    const send = vi.fn();
    const ns = boot({ send });
    const btn = document.getElementById("evt")!;
    const chainTypes = ["dblclick", "contextmenu", "dragstart", "drop"];
    for (const type of chainTypes) {
      ns.__emitForTest(dispatched(btn, new Event(type, { bubbles: true })));
    }
    expect(send).toHaveBeenCalledTimes(chainTypes.length);
    chainTypes.forEach((type, i) => {
      expect(send.mock.calls[i][0]).toEqual({
        type,
        chain: ns.computeChain(btn),
        ts: expect.any(Number),
      });
    });
  });

  it("dragend 上抛且不带 chain", () => {
    mountBody('<button id="drag-src">源</button>');
    const send = vi.fn();
    const ns = boot({ send });
    ns.__emitForTest(
      dispatched(
        document.getElementById("drag-src")!,
        new Event("dragend", { bubbles: true }),
      ),
    );
    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["ts", "type"]);
    expect(payload.type).toBe("dragend");
    expect(typeof payload.ts).toBe("number");
  });

  it("双击落在勾选框 / 文件输入上不上抛 dblclick", () => {
    mountBody('<input id="cb" type="checkbox" /><input id="up" type="file" />');
    const send = vi.fn();
    const ns = boot({ send });
    ns.__emitForTest(
      dispatched(
        document.getElementById("cb")!,
        new Event("dblclick", { bubbles: true }),
      ),
    );
    ns.__emitForTest(
      dispatched(
        document.getElementById("up")!,
        new Event("dblclick", { bubbles: true }),
      ),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it("CAPTURED_TYPES 含九种事件类型", () => {
    expect(CAPTURE_SCRIPT).toContain(
      '"click", "input", "change", "keydown", "dblclick", "contextmenu", "dragstart", "drop", "dragend"',
    );
  });
});

describe("导航检测", () => {
  it("setInterval(300ms) 轮询：pushState 变更 location.href 后发 navigate，无变化不发", () => {
    mountBody("<button>x</button>");
    const send = vi.fn();
    boot({ send });
    window.history.pushState({}, "", "/spa-page");
    vi.advanceTimersByTime(299);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      type: "navigate",
      url: "http://localhost:3000/spa-page",
    });
    vi.advanceTimersByTime(300);
    expect(send).toHaveBeenCalledTimes(1); // 无变化不重复发
  });

  it("pagehide：即时比对 location.href 发 navigate（不依赖轮询）", () => {
    mountBody("<button>x</button>");
    const send = vi.fn();
    boot({ send });
    window.history.pushState({}, "", "/pagehide-page");
    window.dispatchEvent(new Event("pagehide"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      type: "navigate",
      url: "http://localhost:3000/pagehide-page",
    });
  });
});

describe("拾取模式", () => {
  it("pick 态 click 拦截（preventDefault/stopPropagation/stopImmediatePropagation）并发 pick 结果后退出", () => {
    mountBody('<button id="pb">确定</button>');
    const send = vi.fn();
    const ns = boot({ send });
    const btn = document.getElementById("pb")!;
    ns.pick("locator");
    expect(document.getElementById(OVERLAY_ID)!.style.display).toBe("block");
    const calls: string[] = [];
    ns.__emitForTest(stubClick(btn, calls));
    expect(calls).toEqual([
      "preventDefault",
      "stopPropagation",
      "stopImmediatePropagation",
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      type: "pick",
      mode: "locator",
    });
    expect((send.mock.calls[0][0] as { chain: LocatorChain }).chain).toEqual(
      ns.computeChain(btn),
    );
    expect(document.getElementById(OVERLAY_ID)!.style.display).toBe("none");
    // 拾取完成自动退出：后续 click 恢复正常录制（且不被拦截——cancelable
    // 事件 defaultPrevented 保持 false）
    const ev = clickEvent();
    btn.dispatchEvent(ev);
    ns.__emitForTest(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
    expect((send.mock.calls[1][0] as { type: string }).type).toBe("click");
  });

  it("pickCancel：退出拾取态，click 不再拦截", () => {
    mountBody('<button id="pc">取消</button>');
    const send = vi.fn();
    const ns = boot({ send });
    ns.pick("locator");
    ns.pickCancel();
    emitClick(ns, document.getElementById("pc")!);
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0][0] as { type: string }).type).toBe("click");
  });

  it("拾取态 mousemove：hover 类高亮 + overlay 显示 chain 首 hint 文本", () => {
    mountBody('<span id="hi">你好</span>');
    const send = vi.fn();
    const ns = boot({ send });
    ns.pick("locator");
    const span = document.getElementById("hi")!;
    span.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(span.classList.contains(HOVER_CLASS)).toBe(true);
    const overlay = document.getElementById(OVERLAY_ID)!;
    expect(overlay.style.display).toBe("block");
    expect(overlay.textContent).toBe("text 你好");
    ns.pickCancel();
    expect(span.classList.contains(HOVER_CLASS)).toBe(false);
    expect(overlay.style.display).toBe("none");
  });
});

describe("指示条与样式注入", () => {
  it("boot 即注入 style#__tianshu-rec-style 与页顶录制指示条", () => {
    mountBody("<p>x</p>");
    boot();
    const style = document.getElementById(STYLE_ID)!;
    expect(style.parentElement).toBe(document.head);
    expect(style.textContent).toContain("#3b82f6");
    expect(style.textContent).toContain("pointer-events: none");
    expect(style.textContent).toContain(`#${BAR_ID}`);
    expect(style.textContent).toContain("position: fixed");
    expect(style.textContent).toContain("height: 24px");
    const bar = document.getElementById(BAR_ID)!;
    expect(bar.textContent).toBe("录制中 · Recording");
    const overlay = document.getElementById(OVERLAY_ID)!;
    expect(overlay.style.display).toBe("none");
  });
});

describe("防重入", () => {
  it("二次求值幂等：指示条不重复、监听器不翻倍", () => {
    mountBody("<button>幂等</button>");
    const send = vi.fn();
    boot({ send });
    new Function("window", "document", CAPTURE_SCRIPT)(window, document);
    expect(document.querySelectorAll(`#${BAR_ID}`)).toHaveLength(1);
    expect(document.querySelectorAll(`#${OVERLAY_ID}`)).toHaveLength(1);
    const btn = document.querySelector("button")!;
    (windowObj().__tianshuRec as RecNamespace).__emitForTest(
      dispatched(btn, clickEvent()),
    );
    expect(send).toHaveBeenCalledTimes(1);
  });
});
