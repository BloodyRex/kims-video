/**
 * resourceTags.js — 资源标签生成（纯函数，可单测）
 * 只根据 Worker 返回的结构化字段（res / source / hdr / audio / subs / rawDisc / sizeBytes）生成标签，
 * 字段为空就不显示标签，不推断任何信息。
 */

export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "";
  const gb = n / 1024 ** 3;
  if (gb >= 1) return `${gb >= 10 ? gb.toFixed(1) : gb.toFixed(2)} GB`;
  const mb = n / 1024 ** 2;
  return `${Math.round(mb)} MB`;
}

const SOURCE_LABEL = {
  remux: "REMUX",
  bluray: "BluRay",
  webdl: "WEB-DL",
  webrip: "WEBRip",
  hdtv: "HDTV",
};

/** 网盘 / 链接类型显示名（PanSou 返回的 disk 字段；未识别 → 空串不显示） */
const DISK_LABEL = {
  quark: ["夸克网盘", "Quark"],
  baidu: ["百度网盘", "Baidu"],
  aliyun: ["阿里云盘", "Aliyun"],
  "115": ["115 网盘", "115"],
  uc: ["UC 网盘", "UC"],
  xunlei: ["迅雷网盘", "Xunlei"],
  tianyi: ["天翼云盘", "Tianyi"],
  mobile: ["移动云盘", "Mobile"],
  "123": ["123 云盘", "123"],
  pikpak: ["PikPak", "PikPak"],
  guangya: ["光鸭云盘", "Guangya"],
  magnet: ["磁力链接", "Magnet"],
  ed2k: ["电驴链接", "eD2k"],
};

export function diskLabel(disk, zh = true) {
  const hit = DISK_LABEL[String(disk || "").toLowerCase()];
  return hit ? hit[zh ? 0 : 1] : "";
}

export function resourceTagList(item, zh = true) {
  const out = [];
  const diskText = diskLabel(item?.disk, zh);
  if (diskText) out.push({ key: "disk", label: diskText, tone: "disk" });
  // 链接可用性（Worker / 懒校验结果：ok=已验证；unknown=未确认；unchecked 不显示；bad 已在 Worker 剔除）
  if (item?.linkState === "ok") out.push({ key: "link", label: zh ? "已验证" : "Verified", tone: "verified" });
  else if (item?.linkState === "unknown") out.push({ key: "link", label: zh ? "未确认" : "Unverified", tone: "unknown" });
  const res = Number(item?.res) || 0;
  if (res > 0) {
    out.push({ key: "res", label: res >= 2160 ? "4K" : `${res}P`, tone: "res" });
  }
  if (item?.source && SOURCE_LABEL[item.source]) {
    out.push({ key: "source", label: SOURCE_LABEL[item.source], tone: "source" });
  }
  if (item?.hdr === "dv") out.push({ key: "hdr", label: zh ? "杜比视界" : "Dolby Vision", tone: "hdr" });
  else if (item?.hdr === "hdr10plus") out.push({ key: "hdr", label: "HDR10+", tone: "hdr" });
  else if (item?.hdr === "hdr") out.push({ key: "hdr", label: "HDR", tone: "hdr" });

  const a = item?.audio || {};
  if (a.atmos) out.push({ key: "audio", label: zh ? "全景声" : "Atmos", tone: "audio" });
  else if (a.truehd) out.push({ key: "audio", label: "TrueHD", tone: "audio" });
  else if (a.dtshd) out.push({ key: "audio", label: "DTS-HD", tone: "audio" });
  else if (a.dts) out.push({ key: "audio", label: "DTS", tone: "audio" });
  else if (a.ddp) out.push({ key: "audio", label: "DDP", tone: "audio" });
  else if (a.ac3) out.push({ key: "audio", label: "AC-3", tone: "audio" });
  else if (a.aac) out.push({ key: "audio", label: "AAC", tone: "audio" });

  if (item?.subs === "zh") out.push({ key: "subs", label: zh ? "中文字幕" : "ZH subs", tone: "subs" });
  else if (item?.subs === "en") out.push({ key: "subs", label: zh ? "英文字幕" : "EN subs", tone: "subs-dim" });

  if (item?.rawDisc) out.push({ key: "disc", label: zh ? "原盘镜像" : "RAW disc", tone: "warn" });

  const seasons = Array.isArray(item?.seasons) ? item.seasons : [];
  const seasonLabel = item?.seasonLabel; // 由调用方在"其它季"列表里传入
  if (seasonLabel) out.push({ key: "season", label: seasonLabel, tone: "season" });
  else if (seasons.length === 1) out.push({ key: "season", label: `S${seasons[0]}`, tone: "season" });

  // 来源标识（第三方索引来源，透明标注）
  if (item?.provider === "pansou") out.push({ key: "provider", label: "PanSou", tone: "provider" });
  else if (item?.provider === "cue") out.push({ key: "provider", label: "Cue", tone: "provider" });

  // 本次检索该来源失败，沿用的旧缓存结果（避免误以为是刚搜到的）
  if (item?.stale) out.push({ key: "stale", label: zh ? "上次结果" : "Stale", tone: "warn" });

  return out;
}

export const TAG_TONE_CLASS = {
  disk: "bg-[#00ffff] text-black border-black",
  res: "bg-[#ff00ff] text-white border-white",
  source: "bg-black text-white border-gray-600",
  hdr: "bg-black text-[#00ffff] border-[#00ffff]",
  audio: "bg-[#ffff00] text-black border-black",
  subs: "bg-[#00ff00] text-black border-black",
  "subs-dim": "bg-black text-gray-300 border-gray-600",
  warn: "bg-[#ff8800] text-black border-black",
  season: "bg-white text-black border-black",
  provider: "bg-[#111] text-gray-300 border-gray-500",
  verified: "bg-[#00ff00] text-black border-black",
  unknown: "bg-[#ffdd00] text-black border-black",
};
