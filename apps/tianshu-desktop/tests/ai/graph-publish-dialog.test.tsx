// @vitest-environment jsdom
/**
 * 发布确认对话框（工作流团队共享 Task 7，设计 §6.6；裁定 P-10 / P-37）：发布闸
 * 列出的内嵌密钥按图分组、每项一个默认不勾的复选框；有一项没勾「确认并发布」就
 * 禁用并出「以下密钥未确认——确认携带或先移除」；全勾才放行（确认 = 全部携带，
 * 没有「只带一部分」）。规则文案按 hit.rule 走 i18n（未知 rule 原样显示）。
 * 真实 i18n（zh-CN）据文案断言；对话框是受控的、没有触发器。仓库未装 jest-dom。
 */
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

import "../../src-react/i18n";
import GraphPublishDialog from "../../src-react/domains/ai/orchestration/components/graph-publish-dialog";
import GraphSecretConfirmDialog from "../../src-react/domains/ai/orchestration/components/graph-secret-confirm-dialog";
import type { GraphTeamSecretHit } from "../../src-react/domains/ai/orchestration/api/graph-team-library.api";

// —— 夹具 ——

const hit = (over: Partial<GraphTeamSecretHit> = {}): GraphTeamSecretHit => ({
  graphId: 1,
  graphName: "主流程",
  nodeName: "调用接口",
  nodeKind: "http",
  fieldPath: "auth.token",
  rule: "http.auth.bearer.token",
  ...over,
});

/** 两张图三项：主流程同一节点命中两条规则（不同 fieldPath）、子流程一项 */
const HITS: GraphTeamSecretHit[] = [
  hit(),
  hit({ fieldPath: "headers[2].value", rule: "http.headers.value" }),
  hit({
    graphId: 2,
    graphName: "子流程",
    nodeName: "发邮件",
    nodeKind: "email",
    fieldPath: "password",
    rule: "email.password",
  }),
];

const TITLE = "发布到团队：确认内嵌密钥";
const UNCONFIRMED = "以下密钥未确认——确认携带或先移除";
const CONFIRM = "确认并发布";

// —— 挂载 ——

type Props = ComponentProps<typeof GraphPublishDialog>;

function mount(props: Partial<Props> = {}) {
  const onConfirm = vi.fn();
  const onOpenChange = vi.fn();
  const element = (over: Partial<Props>) => (
    <GraphPublishDialog
      open
      hits={HITS}
      publishing={false}
      onConfirm={onConfirm}
      onOpenChange={onOpenChange}
      {...over}
    />
  );
  const { rerender } = render(element(props));
  return { rerender, element, onConfirm, onOpenChange };
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

// —— 查询助手 ——

const dialog = () => screen.getByRole("dialog", { name: TITLE });
const confirmButton = () =>
  within(dialog()).getByRole("button", { name: CONFIRM }) as HTMLButtonElement;
const checkboxes = () =>
  within(dialog()).getAllByRole("checkbox") as HTMLButtonElement[];
const checkAll = () => {
  for (const box of checkboxes()) {
    fireEvent.click(box);
  }
};

// —— 用例 ——

describe("发布确认对话框", () => {
  it("有密钥：按图分组列清单、默认全不勾、说明含「全员可见并进版本快照」；确认按钮禁用并提示未确认", () => {
    mount();
    const box = dialog();
    // 分组：两张图各一个组头；三项各一个复选框，全是未勾
    expect(within(box).getByText("主流程")).toBeTruthy();
    expect(within(box).getByText("子流程")).toBeTruthy();
    expect(checkboxes().map((b) => b.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "false",
    ]);
    // 每项：「<种类> 节点「<节点名>」」（种类文案复用编辑器的 kind 标签）+ 规则文案（按 rule 走 i18n）
    // + 等宽的字段路径；复选框的可访问名是这三样合起来（终审修复波 C13：带 fieldPath）
    expect(within(box).getAllByText("HTTP 节点「调用接口」")).toHaveLength(2);
    expect(within(box).getByText("邮件 节点「发邮件」")).toBeTruthy();
    expect(checkboxes()[0].getAttribute("aria-label")).toBe(
      "HTTP 节点「调用接口」 Bearer Token auth.token",
    );
    expect(checkboxes()[1].getAttribute("aria-label")).toBe(
      "HTTP 节点「调用接口」 敏感请求头 headers[2].value",
    );
    expect(within(box).getByText("Bearer Token")).toBeTruthy();
    expect(within(box).getByText("敏感请求头")).toBeTruthy();
    expect(within(box).getByText("SMTP 密码")).toBeTruthy();
    const path = within(box).getByText("headers[2].value");
    expect(path.className).toContain("font-mono");
    expect(within(box).getByText("auth.token").className).toContain(
      "font-mono",
    );
    // 勾选说明（一句里含「勾选后该项随工作流进入团队库，全员可见并进版本快照」）
    expect(
      within(box).getByText(
        /勾选后该项随工作流进入团队库，全员可见并进版本快照/,
      ),
    ).toBeTruthy();
    // 未全勾：提示在、确认禁用
    expect(within(box).getByText(UNCONFIRMED)).toBeTruthy();
    expect(confirmButton().disabled).toBe(true);
  });

  it("勾一部分仍不放行；全部勾选后放开，未确认提示消失", () => {
    mount();
    fireEvent.click(checkboxes()[0]);
    expect(confirmButton().disabled).toBe(true);
    expect(within(dialog()).getByText(UNCONFIRMED)).toBeTruthy();
    fireEvent.click(checkboxes()[1]);
    fireEvent.click(checkboxes()[2]);
    expect(
      checkboxes().every((b) => b.getAttribute("aria-checked") === "true"),
    ).toBe(true);
    expect(confirmButton().disabled).toBe(false);
    expect(within(dialog()).queryByText(UNCONFIRMED)).toBeNull();
  });

  it("「确认并发布」只在全勾后调 onConfirm（一次）；发布中按钮禁用", () => {
    const { onConfirm, rerender, element } = mount();
    checkAll();
    fireEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledTimes(1);
    rerender(element({ publishing: true }));
    expect(confirmButton().disabled).toBe(true);
    expect(confirmButton().getAttribute("aria-busy")).toBe("true");
  });

  it("「取消」只关框（onOpenChange(false)），不调 onConfirm", () => {
    const { onConfirm, onOpenChange } = mount();
    checkAll();
    fireEvent.click(within(dialog()).getByRole("button", { name: "取消" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("关了再开：上次的勾选不保留（重新默认全不勾）", async () => {
    const { rerender, element } = mount();
    checkAll();
    rerender(element({ open: false }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(element({ open: true }));
    expect(
      checkboxes().every((b) => b.getAttribute("aria-checked") === "false"),
    ).toBe(true);
    expect(confirmButton().disabled).toBe(true);
  });

  it("密钥清单换了（同一轮开着）：新出现的项默认不勾（插在所属图的组里）", () => {
    const { rerender, element } = mount();
    checkAll();
    const more = [
      ...HITS,
      hit({ fieldPath: "url", rule: "http.url.userinfo" }),
    ];
    rerender(element({ hits: more }));
    // 新项属于「主流程」组，排在同组两项之后、「子流程」那项之前
    const states = checkboxes().map((b) => b.getAttribute("aria-checked"));
    expect(states).toEqual(["true", "true", "false", "true"]);
    expect(confirmButton().disabled).toBe(true);
  });

  it("规则文案走 rule → i18n；没登记的 rule 原样显示 rule 键", () => {
    mount({ hits: [hit({ rule: "custom.unknownRule" })] });
    expect(within(dialog()).getByText("custom.unknownRule")).toBeTruthy();
  });

  it("节点种类文案跟着 nodeKind 走编辑器的 kind 标签（通知 / 数据库）", () => {
    mount({
      hits: [
        hit({
          nodeName: "发通知",
          nodeKind: "notify",
          rule: "notify.webhookUrl",
        }),
        hit({
          nodeName: "查库",
          nodeKind: "database",
          rule: "database.direct.host",
        }),
      ],
    });
    expect(within(dialog()).getByText("通知 节点「发通知」")).toBeTruthy();
    expect(within(dialog()).getByText("数据库 节点「查库」")).toBeTruthy();
  });

  it("关框时 open=false 不渲染任何东西", () => {
    mount({ open: false });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

// —— 同步的密钥确认（终审修复波 C6，裁定 P-61）：与发布确认同一个组件，文案换成同步那一套 ——

describe("同步的密钥确认对话框（同一组件、另一套文案）", () => {
  it("标题 / 确认按钮是同步那两句、勾选说明沿用发布那句；勾选语义相同（默认不勾、全勾才放开）", () => {
    render(
      <GraphSecretConfirmDialog
        open
        hits={HITS}
        busy={false}
        title="同步到团队：确认内嵌密钥"
        explain="检测到以下密钥字段内嵌在工作流里。"
        confirmLabel="确认并同步"
        onOpenChange={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );
    const box = screen.getByRole("dialog", {
      name: "同步到团队：确认内嵌密钥",
    });
    expect(
      within(box).getByText("检测到以下密钥字段内嵌在工作流里。"),
    ).toBeTruthy();
    const confirm = within(box).getByRole("button", {
      name: "确认并同步",
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    for (const checkbox of within(box).getAllByRole("checkbox")) {
      fireEvent.click(checkbox);
    }
    expect(confirm.disabled).toBe(false);
    // 清单与发布确认同一套：按图分组、三项
    expect(within(box).getAllByRole("checkbox")).toHaveLength(3);
    expect(within(box).getByText("子流程")).toBeTruthy();
  });
});
