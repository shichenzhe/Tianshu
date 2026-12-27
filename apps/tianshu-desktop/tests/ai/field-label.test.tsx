// @vitest-environment jsdom
/**
 * Field 的标签与控件关联（工作流优化战线「7b 清欠」批 Task 7）：标签带 id，
 * 字段里的 Input / Textarea / Radix Select 触发器 / Radix Switch 经
 * aria-labelledby 引用它——读屏把字段名当控件的可访问名念出来。不用 htmlFor：
 * 一个字段里可以有多个输入框（KeyValueInput）。控件自己给了 aria-label /
 * aria-labelledby 的不被覆盖；不在 Field 里的控件不挂属性。断言走
 * getByRole 的 name（按可访问名找，仓库未装 jest-dom）。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/domains/ai/orchestration/components/node-fields/shared";

afterEach(cleanup);

describe("Field 的标签与控件关联（aria-labelledby）", () => {
  it("Input 在 Field 里：按字段名能找到（aria-labelledby 指向标签）", () => {
    render(
      <Field label="模型">
        <Input />
      </Field>,
    );
    expect(screen.getByRole("textbox", { name: "模型" })).toBeTruthy();
  });

  it("Textarea 在 Field 里：可访问名是字段名", () => {
    render(
      <Field label="提示词">
        <Textarea />
      </Field>,
    );
    expect(screen.getByRole("textbox", { name: "提示词" })).toBeTruthy();
  });

  it("Radix Select 的触发器：可访问名是字段名", () => {
    render(
      <Field label="服务商">
        <Select>
          <SelectTrigger>
            <SelectValue placeholder="选" />
          </SelectTrigger>
        </Select>
      </Field>,
    );
    expect(screen.getByRole("combobox", { name: "服务商" })).toBeTruthy();
  });

  it("Switch 在 Field 里：switch 的可访问名是字段名", () => {
    render(
      <Field label="启用">
        <Switch />
      </Field>,
    );
    expect(screen.getByRole("switch", { name: "启用" })).toBeTruthy();
  });

  it("控件自带 aria-label 时不覆盖", () => {
    render(
      <Field label="模型">
        <Input aria-label="自定义" />
      </Field>,
    );
    expect(screen.getByRole("textbox", { name: "自定义" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "模型" })).toBeNull();
  });

  it("控件自带 aria-labelledby 时不覆盖", () => {
    render(
      <>
        <span id="alias">别名</span>
        <Field label="模型">
          <Input aria-labelledby="alias" />
        </Field>
      </>,
    );
    expect(screen.getByRole("textbox", { name: "别名" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "模型" })).toBeNull();
  });

  it("Input 不在 Field 里：不挂 aria-labelledby", () => {
    render(<Input />);
    expect(
      document.querySelector("input")?.getAttribute("aria-labelledby"),
    ).toBeNull();
  });
});
