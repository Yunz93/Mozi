import { appDataDir, join } from "@tauri-apps/api/path";
import { exists, mkdir, readDir, writeTextFile } from "@tauri-apps/plugin-fs";
import { isTauriEnvironment } from "../../types/filesystem";

export async function draftDirectory() {
  return join(await appDataDir(), "MarkdownPress", "Drafts");
}

export async function listLocalDrafts() {
  if (!isTauriEnvironment()) return [];
  const dir = await draftDirectory();
  if (!(await exists(dir))) return [];
  const entries = (await readDir(dir))
    .filter((item) => item.isFile && /\.md$/i.test(item.name))
    .sort((a, b) => b.name.localeCompare(a.name));
  return Promise.all(
    entries.map(async (item) => ({
      name: item.name
        .slice(0, -3)
        .replace(
          /^(\d{4}-\d\d-\d\d) (\d\d)-(\d\d)-(\d\d)-[a-f0-9]{5}$/i,
          "$1 · $2:$3:$4",
        ),
      path: await join(dir, item.name),
    })),
  );
}

export async function newLocalDraft() {
  const dir = await draftDirectory();
  await mkdir(dir, { recursive: true });
  const now = new Date();
  const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ")
    .replace(/:/g, "-");
  const path = await join(
    dir,
    stamp + "-" + crypto.randomUUID().slice(0, 5) + ".md",
  );
  await writeTextFile(path, "", { createNew: true });
  return path;
}
