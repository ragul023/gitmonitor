const fs = require("fs");
const path = require("path");
const {
  README_END_MARKER,
  README_START_MARKER,
  formatPrEntry,
  hasPrColumn,
  isBotUser,
} = require("./update-contributors");

/**
 * Split a Markdown table row into trimmed cell strings while respecting escaped pipes (`\|`).
 */
const splitTableRow = (line) => {
  const trimmed = String(line || "").trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return null;

  const inner = trimmed.slice(1, -1);
  const cells = [];
  let current = "";

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "\\" && i + 1 < inner.length && inner[i + 1] === "|") {
      current += "\\|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
};

const joinTableRow = (cells) => `| ${cells.join(" | ")} |`;

const rowMatchesUsername = (githubCell = "", username = "") => {
  const escapedUser = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`\\[@${escapedUser}\\]\\(https://github\\.com/${escapedUser}\\)`, "i");
  return regex.test(githubCell);
};

const isPrAlreadyRecorded = (focusText = "", prNumber = "") => {
  const cleanNumber = String(prNumber || "").trim();
  if (!cleanNumber) return false;
  const escapedNum = cleanNumber.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[;\\s])PR #${escapedNum}(?:\\b|:)`, "i").test(focusText);
};

const countExistingPrs = (focusText = "") => {
  const matches = String(focusText || "").match(/\bPR #\d+\b/gi);
  return matches ? matches.length : 0;
};

const updateSectionContributorWork = ({
  sectionText,
  username,
  prNumber,
  prTitle = "",
}) => {
  const cleanUser = String(username || "").trim();
  if (!cleanUser || isBotUser(cleanUser)) {
    return { updated: false, reason: "bot-or-empty", content: sectionText };
  }

  const lines = String(sectionText || "").split(/\r?\n/);
  const lineEnding = sectionText.includes("\r\n") ? "\r\n" : "\n";
  const tableHasPrs = hasPrColumn(sectionText);
  const prEntry = formatPrEntry(prNumber, prTitle);

  let foundIndex = -1;
  let parsedCells = null;

  for (let i = 0; i < lines.length; i += 1) {
    const cells = splitTableRow(lines[i]);
    if (!cells || cells.length < 4) continue;
    if (rowMatchesUsername(cells[1], cleanUser)) {
      foundIndex = i;
      parsedCells = cells;
      break;
    }
  }

  if (foundIndex === -1 || !parsedCells) {
    return { updated: false, reason: "not-listed", content: sectionText };
  }

  const roleCell = parsedCells[2] || "";
  if (/^creator\s*&\s*maintainer$/i.test(roleCell)) {
    return { updated: false, reason: "core-maintainer-static", content: sectionText };
  }

  const isFiveColRow = parsedCells.length >= 5;
  const existingPrCountCell = isFiveColRow ? parsedCells[3] : "";
  const existingFocus = isFiveColRow ? parsedCells[4] : parsedCells[3];

  if (isPrAlreadyRecorded(existingFocus, prNumber)) {
    return { updated: false, reason: "pr-already-recorded", content: sectionText };
  }

  const nextFocus = existingFocus && existingFocus !== "—"
    ? `${existingFocus}; ${prEntry}`
    : prEntry;

  const parsedCount = Number.parseInt(existingPrCountCell, 10);
  const nextPrCount = Number.isInteger(parsedCount) && parsedCount >= 0
    ? parsedCount + 1
    : Math.max(1, countExistingPrs(existingFocus) + 1);

  const nextCells = tableHasPrs || isFiveColRow
    ? [parsedCells[0], parsedCells[1], parsedCells[2], String(nextPrCount), nextFocus]
    : [parsedCells[0], parsedCells[1], parsedCells[2], nextFocus];

  lines[foundIndex] = joinTableRow(nextCells);
  return {
    updated: true,
    reason: "work-updated",
    prCount: nextPrCount,
    content: lines.join(lineEnding),
  };
};

/**
 * Update an already-listed community contributor's PR count and Focus in CONTRIBUTORS.md.
 * Leaves "## Core Maintainer" untouched and skips contributors who are not yet listed.
 */
const updateContributorWorkInMarkdown = ({
  markdown,
  username,
  prNumber,
  prTitle = "",
}) => {
  const sectionMarker = "## Community Contributors";
  const sectionIdx = String(markdown || "").indexOf(sectionMarker);
  if (sectionIdx === -1) {
    return { updated: false, reason: "missing-community-section", content: markdown };
  }

  const before = markdown.slice(0, sectionIdx);
  const sectionBody = markdown.slice(sectionIdx);
  const result = updateSectionContributorWork({
    sectionText: sectionBody,
    username,
    prNumber,
    prTitle,
  });

  if (!result.updated) {
    return { updated: false, reason: result.reason, content: markdown };
  }

  return {
    updated: true,
    reason: result.reason,
    prCount: result.prCount,
    content: `${before}${result.content}`,
  };
};

/**
 * Update an already-listed community contributor's PR count and Focus inside README.md markers.
 */
const updateContributorWorkInReadme = ({
  markdown,
  username,
  prNumber,
  prTitle = "",
}) => {
  const startIdx = String(markdown || "").indexOf(README_START_MARKER);
  const endIdx = String(markdown || "").indexOf(README_END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return { updated: false, reason: "missing-markers", content: markdown };
  }

  const blockStart = startIdx + README_START_MARKER.length;
  const blockBody = markdown.slice(blockStart, endIdx);
  const result = updateSectionContributorWork({
    sectionText: blockBody,
    username,
    prNumber,
    prTitle,
  });

  if (!result.updated) {
    return { updated: false, reason: result.reason, content: markdown };
  }

  return {
    updated: true,
    reason: result.reason,
    prCount: result.prCount,
    content: `${markdown.slice(0, blockStart)}${result.content}${markdown.slice(endIdx)}`,
  };
};

if (require.main === module) {
  const filePath = path.resolve(
    process.cwd(),
    process.env.CONTRIBUTORS_FILE || "CONTRIBUTORS.md"
  );
  const readmeEnv = process.env.README_FILE;
  const readmePath =
    readmeEnv === ""
      ? ""
      : path.resolve(process.cwd(), readmeEnv || "README.md");
  const username = process.env.PR_AUTHOR || "";
  const prNumber = process.env.PR_NUMBER || "";
  const prTitle = process.env.PR_TITLE || "";

  const current = fs.readFileSync(filePath, "utf8");
  const result = updateContributorWorkInMarkdown({
    markdown: current,
    username,
    prNumber,
    prTitle,
  });

  if (result.updated) {
    fs.writeFileSync(filePath, result.content, "utf8");
    console.log(`Updated ${filePath} for @${username} (${result.reason}, PRs=${result.prCount})`);
  } else {
    console.log(`Skipped ${filePath} for @${username || "unknown"} (${result.reason})`);
  }

  if (readmePath && fs.existsSync(readmePath)) {
    const readmeCurrent = fs.readFileSync(readmePath, "utf8");
    const readmeResult = updateContributorWorkInReadme({
      markdown: readmeCurrent,
      username,
      prNumber,
      prTitle,
    });
    if (readmeResult.updated) {
      fs.writeFileSync(readmePath, readmeResult.content, "utf8");
      console.log(`Updated ${readmePath} for @${username} (${readmeResult.reason}, PRs=${readmeResult.prCount})`);
    } else {
      console.log(`Skipped ${readmePath} for @${username || "unknown"} (${readmeResult.reason})`);
    }
  }
}

module.exports = {
  countExistingPrs,
  isPrAlreadyRecorded,
  joinTableRow,
  splitTableRow,
  updateContributorWorkInMarkdown,
  updateContributorWorkInReadme,
};
