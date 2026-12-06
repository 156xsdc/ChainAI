/**
 * Markdown 渲染：极简黑白灰样式
 * - 支持 GFM（表格、任务列表等）
 * - 代码块：右上角悬浮「复制代码」按钮
 * - mermaid 代码块：默认显示代码，点击 👁 渲染
 */
import { memo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { MermaidBlock } from "./MermaidBlock";
import { EchartsBlock } from "./EchartsBlock";
import { copyText } from "../../core/io/clipboard";

/** 从 hast 节点里取出纯文本（用于复制） */
function nodeText(node: unknown): string {
  const n = node as { value?: string; children?: unknown[] } | null | undefined;
  if (!n) return "";
  if (typeof n.value === "string") return n.value;
  if (Array.isArray(n.children)) return n.children.map(nodeText).join("");
  return "";
}

/** 代码块：右上角悬浮复制按钮 */
function CodeBlock({
  code,
  children,
}: {
  code: string;
  children: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyText(code);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="group/code relative my-3">
      <pre className="!m-0">{children}</pre>
      {/* 与消息悬浮操作条同一套语言：小白胶囊 + 单图标，悬停才出现 */}
      <div className="pointer-events-none absolute right-1.5 top-1.5 z-10 opacity-0 transition-opacity duration-150 group-hover/code:pointer-events-auto group-hover/code:opacity-100">
        <button
          onClick={() => void handleCopy()}
          className="flex h-6 w-6 items-center justify-center rounded-full border border-neutral-200/70 bg-white/85 text-neutral-400 shadow-[0_1px_3px_rgba(0,0,0,0.05)] backdrop-blur-sm transition-colors hover:bg-white hover:text-neutral-700"
          title={copied ? "已复制" : "复制代码"}
        >
          {copied ? (
            <Check size={11.5} className="text-emerald-500" />
          ) : (
            <Copy size={11.5} />
          )}
        </button>
      </div>
    </div>
  );
}

const components: Components = {
  code({ className, children, ...props }) {
    const match = /language-(\w+)/.exec(className ?? "");
    const lang = match?.[1];
    const content = String(children).replace(/\n$/, "");
    if (lang === "mermaid") {
      return <MermaidBlock code={content} />;
    }
    if (lang === "echarts" || lang === "echart") {
      return <EchartsBlock code={content} />;
    }
    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  },

  pre({ children, node }) {
    // 找 <pre> 里的 <code>：拿语言标记与纯文本
    const codeNode = (node as { children?: Array<{ tagName?: string; properties?: Record<string, unknown> }> } | undefined)
      ?.children?.find((c) => c?.tagName === "code");
    const rawClass = codeNode?.properties?.className;
    const langClass = Array.isArray(rawClass)
      ? rawClass.map(String).join(" ")
      : String(rawClass ?? "");

    // mermaid / echarts 有自己的渲染与操作条，不加复制按钮，保持原样（含 pre 外观）
    if (/language-(mermaid|echarts?)\b/.test(langClass)) {
      return <pre>{children}</pre>;
    }

    const code = nodeText(codeNode).replace(/\n$/, "");
    return <CodeBlock code={code}>{children}</CodeBlock>;
  },
};

export const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <div className="markdown text-[13.5px] leading-7 text-neutral-800">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
});
