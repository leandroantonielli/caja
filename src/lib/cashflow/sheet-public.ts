type GvizCell = { v?: unknown; f?: string } | null;
type GvizPayload = {
  status?: string;
  table?: {
    cols: { label?: string }[];
    rows: { c: GvizCell[] | null }[];
  };
};

type GvizWindow = Window & {
  google?: {
    visualization?: {
      Query?: {
        setResponse?: (data: GvizPayload) => void;
      };
    };
  };
};

export function spreadsheetIdFromLink(input: string): string | null {
  const text = input.trim();
  const fromUrl = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (fromUrl) return fromUrl[1];
  if (/^[a-zA-Z0-9-_]{25,}$/.test(text)) return text;
  return null;
}

export function formUrlFromLink(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" || !url.hostname.endsWith("google.com")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function cellText(cell: GvizCell): string {
  if (!cell) return "";
  if (typeof cell.f === "string" && cell.f.trim()) return cell.f;
  if (typeof cell.v === "string") {
    const date = cell.v.match(/^Date\((\d+),(\d+),(\d+)(?:,(\d+),(\d+)(?:,(\d+))?)?\)$/);
    if (!date) return cell.v;
    const day = date[3].padStart(2, "0");
    const month = String(Number(date[2]) + 1).padStart(2, "0");
    const hour = (date[4] ?? "0").padStart(2, "0");
    const minute = (date[5] ?? "0").padStart(2, "0");
    const second = (date[6] ?? "0").padStart(2, "0");
    return `${day}/${month}/${date[1]} ${hour}:${minute}:${second}`;
  }
  if (typeof cell.v === "number" && Number.isFinite(cell.v)) return String(cell.v);
  return "";
}

export function gvizToRows(payload: GvizPayload): string[][] {
  const table = payload.table;
  if (!table) return [];
  const header = table.cols.map((col) => col.label ?? "");
  const body = table.rows.map((row) => (row.c ?? []).map((cell) => cellText(cell)));
  return [header, ...body];
}

export function loadRespuestas(spreadsheetId: string): Promise<string[][]> {
  return new Promise((resolve, reject) => {
    const host = window as GvizWindow;
    const previous = host.google?.visualization?.Query?.setResponse;
    const script = document.createElement("script");
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(
        new Error(
          "El Sheet no respondió. Compartilo como «cualquiera con el enlace puede ver» y volvé a intentar.",
        ),
      );
    }, 20000);

    function cleanup() {
      window.clearTimeout(timeout);
      script.remove();
      if (host.google?.visualization?.Query) host.google.visualization.Query.setResponse = previous;
    }

    host.google = host.google ?? {};
    host.google.visualization = host.google.visualization ?? {};
    host.google.visualization.Query = host.google.visualization.Query ?? {};
    host.google.visualization.Query.setResponse = (data) => {
      cleanup();
      if (data?.status !== "ok") {
        reject(new Error("No pude leer la pestaña Respuestas. Revisá que exista y que el link sea de ese archivo."));
        return;
      }
      resolve(gvizToRows(data));
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("No pude abrir el Sheet. Revisá el link."));
    };
    script.src = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent("Respuestas")}&headers=1`;
    document.head.appendChild(script);
  });
}
