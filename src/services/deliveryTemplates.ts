import type { CSSProperties } from "react";

type Template = {
  accent: string;
  title?: CSSProperties;
  section: CSSProperties;
  body?: CSSProperties;
  quote?: CSSProperties;
  divider?: CSSProperties;
  tableHeader?: CSSProperties;
};

const serif = 'Georgia, "Songti SC", "Noto Serif CJK SC", SimSun, serif';

// 沿用草稿里的主题标识。缩略图、预览和发送的正文共用二级标题样式。
const deliveryTemplates = {
  ink: {
    accent: "#a65f43",
    section: { borderBottom: "1px solid #a65f4350" },
  },
  bamboo: {
    accent: "#187362",
    section: {
      borderBottom: "1px solid #18736250",
      borderLeft: "4px solid #187362",
      paddingLeft: ".6em",
    },
  },
  night: {
    accent: "#354f75",
    section: {
      borderBottom: "none",
      backgroundColor: "#354f75",
      color: "white",
      padding: ".35em .65em",
    },
  },
  letter: {
    accent: "#813e59",
    title: { textAlign: "center", fontFamily: serif, letterSpacing: ".06em" },
    section: {
      textAlign: "center",
      fontFamily: serif,
      letterSpacing: ".12em",
      fontSize: "1.36em",
      borderBottom: "none",
      padding: ".45em 0",
    },
    body: { fontFamily: serif, lineHeight: "2", color: "#41373b" },
    quote: {
      backgroundColor: "#fff9fa",
      borderLeft: "none",
      borderTop: "1px solid #dfc9d1",
      borderBottom: "1px solid #dfc9d1",
      borderRadius: "0",
      color: "#69394c",
    },
    divider: {
      width: "22%",
      margin: "2em auto",
      borderTop: "3px double #b38697",
    },
    tableHeader: { backgroundColor: "#f8edf1", color: "#69394c" },
  },
  sky: {
    accent: "#176199",
    title: { color: "#133e64" },
    section: {
      fontSize: "1.28em",
      borderBottom: "none",
      backgroundColor: "#e2f2ff",
      borderRadius: ".5em",
      padding: ".48em .75em",
    },
    body: { color: "#233e53", lineHeight: "1.85" },
    quote: {
      backgroundColor: "#f3f9ff",
      border: "1px solid #c7e3f7",
      borderRadius: ".8em",
      color: "#315577",
    },
    divider: { borderTop: "2px dashed #9cc8e7", margin: "1.8em 0" },
    tableHeader: { backgroundColor: "#e2f2ff", color: "#134d7c" },
  },
  bulletin: {
    accent: "#b33426",
    title: {
      color: "#212124",
      fontWeight: 800,
      borderTop: "5px solid #b33426",
      paddingTop: ".5em",
    },
    section: {
      color: "#212124",
      fontSize: "1.32em",
      fontWeight: 800,
      borderTop: "2px solid #212124",
      borderBottom: "none",
      padding: ".45em 0 0",
    },
    body: { color: "#2c2c30", lineHeight: "1.75" },
    quote: {
      backgroundColor: "#fff6f1",
      borderLeft: "5px solid #b33426",
      borderRadius: "0",
      color: "#542c25",
    },
    divider: {
      width: "3em",
      borderTop: "4px solid #b33426",
      margin: "1.8em 0",
    },
    tableHeader: { backgroundColor: "#27272a", color: "#ffffff" },
  },
} satisfies Record<string, Template>;

export type Palette = keyof typeof deliveryTemplates;
export const templateIds = Object.keys(deliveryTemplates) as Palette[];

export function getDeliveryTemplate(id: Palette): Template {
  return deliveryTemplates[id] ?? deliveryTemplates.ink;
}

/** 发布渠道可能移除样式表，所有排版都写入正文节点。 */
export function applyDeliveryTemplate(host: HTMLElement, id: Palette) {
  const template = getDeliveryTemplate(id);
  const { accent } = template;
  function style(selector: string, properties?: CSSProperties) {
    if (!properties) return;
    for (const node of host.querySelectorAll<HTMLElement>(selector)) {
      Object.assign(node.style, properties);
    }
  }
  Object.assign(host.style, template.body);
  style("h1,h2,h3,h4,h5,h6,a", { color: accent });
  style("h2", template.section);
  style("blockquote", {
    borderLeftColor: accent,
    backgroundColor: accent + "0e",
    ...template.quote,
  });
  if (template.quote) {
    style("blockquote > p:first-child", { marginTop: "0" });
    style("blockquote > p:last-child", { marginBottom: "0" });
    style("strong", { color: accent });
  }
  style("hr", template.divider);
  style("th", template.tableHeader);
  style("h2 strong,h2 a,th strong,th a", { color: "inherit" });
}
