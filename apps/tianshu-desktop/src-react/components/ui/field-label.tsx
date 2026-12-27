import { createContext, useContext, type ReactNode } from "react";

/** 字段标签的 id（Field 与字段内控件的关联）。Field 把自己标签的 id 放进
 *  上下文，字段里的控件（Input / Textarea / SelectTrigger / Switch）经
 *  useFieldLabelling 以 aria-labelledby 引用它——读屏把字段名当控件的可访问名
 *  念出来，Radix Select 的触发器按钮也因此有了可访问名。用 aria-labelledby 而
 *  不是 htmlFor：一个字段里可以有多个输入框（KeyValueInput），htmlFor 只能指
 *  一个还会撞 id；引用则各挂各的，调用点零改动 */
const FieldLabelContext = createContext<string | null>(null);

export function FieldLabelProvider({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  return (
    <FieldLabelContext.Provider value={id}>
      {children}
    </FieldLabelContext.Provider>
  );
}

/** 所在字段的标签 id；不在任何 Field 里为 null */
export function useFieldLabelId(): string | null {
  return useContext(FieldLabelContext);
}

type LabellingProps = {
  "aria-label"?: string;
  "aria-labelledby"?: string;
};

type Labelling = { "aria-labelledby"?: string };

/** 控件自己给了可访问名（aria-label 或 aria-labelledby） */
function hasOwnName(props: LabellingProps): boolean {
  return (
    props["aria-label"] !== undefined || props["aria-labelledby"] !== undefined
  );
}

/** 控件的可访问名引用：字段标签在场、且控件自己没给 aria-label /
 *  aria-labelledby 时才指向字段标签，否则是空对象（显式给的优先——调用处
 *  把返回值铺在 {...props} 之后也不会盖掉） */
export function useFieldLabelling(props: LabellingProps): Labelling {
  const labelId = useFieldLabelId();
  if (labelId === null || hasOwnName(props)) {
    return {};
  }
  return { "aria-labelledby": labelId };
}
