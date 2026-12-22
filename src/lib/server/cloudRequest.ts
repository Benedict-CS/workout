/** /api/cloud 寫入請求的格式檢查（純函式，方便測試） */

export class BadRequestError extends Error {}

type Row = Record<string, any> & { id: string };

const isId = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export async function readJsonBody(req: Request): Promise<Record<string, any>> {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new BadRequestError("請求內容不是有效的 JSON");
  }
  return body;
}

/**
 * 取出要寫入的列並依 id 去重（同 id 取最後一筆）。
 * 任何一列缺少 id 就整批拒絕：若默默略過，畫面會顯示儲存成功，資料卻沒有寫入。
 */
export function readRows(body: Record<string, any>): Row[] {
  if (!Array.isArray(body.rows)) throw new BadRequestError("缺少要寫入的資料列");
  const byId = new Map<string, Row>();
  for (const row of body.rows) {
    if (!row || typeof row !== "object" || !isId(row.id)) {
      throw new BadRequestError("資料列缺少 id，未寫入任何資料");
    }
    byId.set(row.id, row);
  }
  return Array.from(byId.values());
}

export function readIds(body: Record<string, any>): string[] {
  if (!Array.isArray(body.ids) || !body.ids.every(isId)) {
    throw new BadRequestError("缺少要刪除的資料 id");
  }
  return Array.from(new Set(body.ids));
}

export function readId(value: unknown): string {
  if (!isId(value)) throw new BadRequestError("缺少資料 id");
  return value;
}
