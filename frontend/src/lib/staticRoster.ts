import { searchKey } from "./matching";

export const maxRosterBytes = 8 * 1024 * 1024;
const maxRows = 5000;
const invalidFile = "名单格式无效或文件已损坏。";
const rosterHeaders = [
  ["学号", "student_id", "studentid"], ["姓名", "name"], ["专业", "major", "major_name"],
  ["班级", "class", "class_name"], ["密码", "初始密码", "password"],
];
const headerKey = (value: string) => searchKey(value).replaceAll("-", "_");

export function rosterFields(row: unknown): string[] | undefined {
  if (!row || typeof row !== "object" || Array.isArray(row)) return;
  const values = new Map(Object.entries(row).map(([key, value]) => [headerKey(key), value]));
  const fields: string[] = [];
  for (let index = 0; index < rosterHeaders.length; index++) {
    const aliases = rosterHeaders[index];
    const alias = aliases.find((label) => values.has(label));
    let value: unknown = alias ? values.get(alias) : "";
    if (index === 0 && Number.isSafeInteger(value)) value = String(value);
    if (index === 4 && value === null) value = "";
    if (typeof value !== "string") return;
    const characters = Array.from(value);
    if (characters.length > (index === 4 ? 256 : 120) || characters.some((char) => /^[\ud800-\udfff]$/.test(char))) return;
    const field = index < 4 ? value.trim() : value.trim() ? value : "";
    if (index < 4 && (!field || /[\x00-\x1f]/.test(field))) return;
    fields.push(field);
  }
  fields[0] = fields[0].normalize("NFKC");
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(fields[0]) ? fields : undefined;
}

function tabularRecords(rows: string[][]) {
  const nonempty = rows.filter((row) => row.some(Boolean));
  const [headers = [], ...records] = nonempty;
  const labels = new Set(headers.map(headerKey));
  if (rosterHeaders.slice(0, 4).some((aliases) => !aliases.some((alias) => labels.has(alias)))) {
    throw new Error("名单表头须包含学号、姓名、专业、班级。");
  }
  if (records.length > maxRows) throw new Error("每次最多导入 5000 条记录。");
  return records.map((row) => Object.fromEntries(headers.slice(0, row.length).map((header, index) => [header, row[index]])));
}

function delimitedRows(text: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && !field) quoted = true;
    else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      row.push(field);
      if (row.some(Boolean)) rows.push(row);
      if (rows.length > maxRows + 1) throw new Error("每次最多导入 5000 条记录。");
      row = [];
      field = "";
      if (char === "\r" && text[index + 1] === "\n") index++;
    } else field += char;
  }
  if (quoted) throw new Error(invalidFile);
  row.push(field);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
const zipError = () => new Error("XLSX 文件已损坏，或使用了不支持的工作表格式。");
const spreadsheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relationshipNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function zipEntries(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let end = bytes.length - 22;
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  while (end >= Math.max(0, bytes.length - 65557) &&
    (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  if (end < Math.max(0, bytes.length - 65557) || u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10)) throw zipError();
  const entries = new Map<string, { offset: number; size: number; expanded: number; method: number; flags: number; crc: number }>();
  let cursor = u32(end + 16);
  const directoryEnd = cursor + u32(end + 12);
  if (directoryEnd > end) throw zipError();
  for (let count = 0; count < u16(end + 10); count++) {
    if (cursor + 46 > directoryEnd || u32(cursor) !== 0x02014b50) throw zipError();
    const nameEnd = cursor + 46 + u16(cursor + 28);
    const next = nameEnd + u16(cursor + 30) + u16(cursor + 32);
    if (next > directoryEnd || u16(cursor + 34)) throw zipError();
    const path = utf8.decode(bytes.subarray(cursor + 46, nameEnd));
    entries.set(path, {
      offset: u32(cursor + 42), size: u32(cursor + 20), expanded: u32(cursor + 24),
      method: u16(cursor + 10), flags: u16(cursor + 8), crc: u32(cursor + 16),
    });
    cursor = next;
  }
  return { view, bytes, entries };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte;
});

async function xlsxRows(file: File) {
  try {
    const { view, bytes, entries } = zipEntries(await file.arrayBuffer());
    const xml = async (path: string) => {
      const entry = entries.get(path);
      if (!entry || entry.flags & 1 || entry.offset + 30 > bytes.length ||
        view.getUint32(entry.offset, true) !== 0x04034b50 || ![0, 8].includes(entry.method)) throw zipError();
      if (entry.expanded > maxRosterBytes) throw new Error("XLSX 工作表过大。");
      const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
      if (start + entry.size > bytes.length) throw zipError();
      let content = bytes.subarray(start, start + entry.size);
      if (entry.method === 8) {
        let decompressor: DecompressionStream;
        try { decompressor = new DecompressionStream("deflate-raw"); }
        catch { throw new Error("当前浏览器无法解压 XLSX，请更新浏览器或另存为 CSV。"); }
        const reader = new Blob([content]).stream().pipeThrough(decompressor).getReader();
        const result = new Uint8Array(entry.expanded);
        let length = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (length + value.length > result.length) throw zipError();
            result.set(value, length);
            length += value.length;
          }
        } catch (error) {
          await reader.cancel().catch(() => {});
          throw error;
        } finally { reader.releaseLock(); }
        content = result.subarray(0, length);
      }
      let crc = 0xffffffff;
      for (let i = 0; i < content.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ content[i]) & 255];
      if (content.length !== entry.expanded || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) throw zipError();
      const source = utf8.decode(content);
      if (/<!\s*(?:DOCTYPE|ENTITY)|\0/i.test(source)) throw zipError();
      const document = new DOMParser().parseFromString(source, "application/xml");
      if (document.getElementsByTagNameNS("*", "parsererror").length) throw zipError();
      return document;
    };

    const workbook = await xml("xl/workbook.xml");
    const sheetId = workbook.getElementsByTagNameNS(spreadsheetNs, "sheet")[0]?.getAttributeNS(relationshipNs, "id");
    if (!sheetId) throw zipError();
    const relationships = await xml("xl/_rels/workbook.xml.rels");
    const relationship = Array.from(relationships.getElementsByTagNameNS("*", "Relationship")).find((row) =>
      row.getAttribute("Id") === sheetId && row.getAttribute("Type")?.endsWith("/worksheet") && row.getAttribute("TargetMode") !== "External");
    const target = relationship?.getAttribute("Target");
    if (!target) throw zipError();
    const path = new URL(target, "https://xlsx.invalid/xl/").pathname.slice(1);
    if (!path.startsWith("xl/worksheets/")) throw zipError();

    const children = (element: Element | null, tag: string) => Array.from(element?.children ?? [])
      .filter((node) => node.localName === tag && node.namespaceURI === spreadsheetNs);
    const cellText = (element: Element | null) => children(element, "t")[0]?.textContent ||
      children(element, "r").map((run) => children(run, "t")[0]?.textContent ?? "").join("");
    const shared = entries.has("xl/sharedStrings.xml")
      ? children((await xml("xl/sharedStrings.xml")).documentElement, "si").map(cellText) : [];
    const sheet = await xml(path);
    const rows: string[][] = [];
    for (const row of children(children(sheet.documentElement, "sheetData")[0] ?? null, "row")) {
      const cells: string[] = [];
      for (const cell of children(row, "c")) {
        const address = /^([A-Z]{1,3})[1-9]\d*$/.exec(cell.getAttribute("r") ?? "");
        if (!address || children(cell, "f").length) continue;
        const column = Array.from(address[1]).reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0);
        if (column > 256) continue;
        const type = cell.getAttribute("t");
        let value = children(cell, "v")[0]?.textContent ?? "";
        if (type === "s") {
          if (!/^\d{1,8}$/.test(value) || Number(value) >= shared.length) throw zipError();
          value = shared[Number(value)];
        } else if (type === "inlineStr") value = cellText(children(cell, "is")[0] ?? null);
        cells[column - 1] = value;
      }
      if (cells.some(Boolean)) rows.push(Array.from(cells, (cell) => cell ?? ""));
      if (rows.length > maxRows + 1) throw new Error("每次最多导入 5000 条记录。");
    }
    return rows;
  } catch (error) {
    if (error instanceof Error && /[\u3400-\u9fff]/.test(error.message)) throw error;
    throw zipError();
  }
}

export async function parseRoster(file: File): Promise<unknown[]> {
  if (file.size > maxRosterBytes) throw new Error("名单文件超过大小限制。");
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "xlsx") return tabularRecords(await xlsxRows(file));
  if (extension !== "csv" && extension !== "tsv" && extension !== "json") {
    throw new Error("请上传 CSV、TSV、JSON 或 XLSX 文件。");
  }
  let text: string;
  try { text = utf8.decode(await file.arrayBuffer()); }
  catch { throw new Error("名单无法按 UTF-8 读取，请重新保存文件。"); }
  if (extension !== "json") return tabularRecords(delimitedRows(text, extension === "tsv" ? "\t" : ","));
  let records: unknown;
  try { records = JSON.parse(text); }
  catch { throw new Error(invalidFile); }
  if (records && typeof records === "object" && !Array.isArray(records)) {
    const wrapper = records as { records?: unknown; default_password_rule?: unknown };
    if (wrapper.default_password_rule !== undefined && wrapper.default_password_rule !== "suda_last6") {
      throw new Error("初始密码规则须为 suda_last6。");
    }
    records = wrapper.records;
  }
  if (!Array.isArray(records) || records.length > maxRows) throw new Error("名单须为记录数组，且每次最多导入 5000 条。");
  return records;
}
