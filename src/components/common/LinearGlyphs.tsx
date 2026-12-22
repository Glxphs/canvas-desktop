import React from "react";
import {
  Atom,
  BookOpen,
  Brain,
  Briefcase,
  Calculator,
  Code2,
  Cog,
  Compass,
  Cpu,
  FlaskConical,
  Globe,
  HeartPulse,
  Landmark,
  Languages,
  Microscope,
  Music,
  Palette,
  Scale,
  TrendingUp,
  Zap,
} from "lucide-react";

export type PriorityLevel = "urgent" | "high" | "medium" | "low" | "none";
export type IssueStatus =
  | "missing"
  | "in_progress"
  | "todo"
  | "backlog"
  | "done"
  | "canceled";

export const PriorityGlyph: React.FC<{ level: PriorityLevel; title?: string }> = ({
  level,
  title,
}) => {
  const label = title ?? `Priority: ${level}`;
  if (level === "urgent") {
    return (
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        aria-label={label}
        className="shrink-0"
      >
        <rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill="var(--status-urgent)" />
        <rect x="7.15" y="4.2" width="1.7" height="4.8" rx="0.85" fill="#fff" />
        <circle cx="8" cy="11.1" r="1" fill="#fff" />
      </svg>
    );
  }
  if (level === "none") {
    return (
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        aria-label={label}
        className="shrink-0"
      >
        <rect x="2.5" y="7.25" width="2.4" height="1.5" rx="0.75" fill="var(--text-3)" />
        <rect x="6.8" y="7.25" width="2.4" height="1.5" rx="0.75" fill="var(--text-3)" />
        <rect x="11.1" y="7.25" width="2.4" height="1.5" rx="0.75" fill="var(--text-3)" />
      </svg>
    );
  }
  const activeBars = level === "high" ? 3 : level === "medium" ? 2 : 1;
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-label={label}
      className="shrink-0"
    >
      <rect
        x="2.5"
        y="9.5"
        width="2.6"
        height="4"
        rx="0.75"
        fill={activeBars >= 1 ? "var(--text-2)" : "var(--bar-inactive)"}
      />
      <rect
        x="6.7"
        y="6.5"
        width="2.6"
        height="7"
        rx="0.75"
        fill={activeBars >= 2 ? "var(--text-2)" : "var(--bar-inactive)"}
      />
      <rect
        x="10.9"
        y="3.5"
        width="2.6"
        height="10"
        rx="0.75"
        fill={activeBars >= 3 ? "var(--text-2)" : "var(--bar-inactive)"}
      />
    </svg>
  );
};

export const StatusRing: React.FC<{ status: IssueStatus; size?: number; title?: string }> = ({
  status,
  size = 15,
  title,
}) => {
  const label = title ?? `Status: ${status.replace("_", " ")}`;
  if (status === "missing") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-label={label}
        className="shrink-0"
      >
        <circle cx="8" cy="8" r="6" stroke="var(--status-urgent)" strokeWidth="1.5" />
        <rect x="7.25" y="4.6" width="1.5" height="4.2" rx="0.75" fill="var(--status-urgent)" />
        <circle cx="8" cy="10.9" r="0.9" fill="var(--status-urgent)" />
      </svg>
    );
  }
  if (status === "in_progress") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-label={label}
        className="shrink-0"
      >
        <circle cx="8" cy="8" r="6" stroke="var(--status-progress)" strokeWidth="1.5" />
        <path d="M8 4.4A3.6 3.6 0 0 1 8 11.6Z" fill="var(--status-progress)" />
      </svg>
    );
  }
  if (status === "done") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-label={label}
        className="shrink-0"
      >
        <circle cx="8" cy="8" r="6.5" fill="var(--status-done)" />
        <path
          d="M5.2 8.2L7.1 10.1L10.9 6.1"
          stroke="#fff"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (status === "backlog") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-label={label}
        className="shrink-0"
      >
        <circle
          cx="8"
          cy="8"
          r="6"
          stroke="var(--status-backlog)"
          strokeWidth="1.5"
          strokeDasharray="2.6 2.6"
        />
      </svg>
    );
  }
  if (status === "canceled") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        aria-label={label}
        className="shrink-0"
      >
        <circle cx="8" cy="8" r="6.5" fill="var(--text-3)" />
        <path
          d="M5.7 5.7L10.3 10.3M10.3 5.7L5.7 10.3"
          stroke="var(--bg-main)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-label={label}
      className="shrink-0"
    >
      <circle cx="8" cy="8" r="6" stroke="var(--status-todo)" strokeWidth="1.5" />
    </svg>
  );
};

export const LabelPill: React.FC<{
  color: string;
  label: string;
  className?: string;
}> = ({ color, label, className = "" }) => (
  <span className={`linear-pill ${className}`}>
    <span className="linear-pill-dot" style={{ background: color }} />
    <span>{label}</span>
  </span>
);

const SECTION_TOKEN_RE = /^(L|T|LA|LB|R|S|SEC|LEC|TUT|LAB)\d*[A-Z]?$/i;

export function courseInitials(code?: string, name?: string): string {
  const src = (code || name || "C").trim();
  const alphaWords = src
    .split(/[^A-Za-z]+/)
    .filter((w) => w.length > 0 && !SECTION_TOKEN_RE.test(w));
  if (alphaWords.length === 1) {
    return alphaWords[0].slice(0, 2).toUpperCase();
  }
  if (alphaWords.length >= 2) {
    // If the first word is a department code (3-5 uppercase letters like MGMT, COMP), prefer its first 2 letters
    if (/^[A-Z]{2,5}$/.test(alphaWords[0])) {
      return alphaWords[0].slice(0, 2).toUpperCase();
    }
    return (alphaWords[0][0] + alphaWords[1][0]).toUpperCase();
  }
  const letters = src.replace(/[^A-Za-z0-9]/g, "");
  return (letters.slice(0, 2) || "CO").toUpperCase();
}

export function courseShortCode(code?: string, name?: string): string {
  const raw = (code || name || "").trim();
  if (!raw) return "GEN";
  const coded = raw.match(/^([A-Za-z]{2,5})\s*-?\s*(\d{3,4}[A-Za-z]?)(?![A-Za-z0-9])/);
  if (coded) return `${coded[1].toUpperCase()} ${coded[2].toUpperCase()}`;
  // Anything else: the first word, shortened
  const firstToken = raw.split(/\s+[-–—(]/)[0].trim();
  const parts = firstToken.split(/\s+/);
  if (parts.length >= 2 && parts[0].length <= 5 && /^\d/.test(parts[1])) {
    return `${parts[0].toUpperCase()} ${parts[1].slice(0, 4)}`;
  }
  return parts[0].slice(0, 8).toUpperCase();
}

/**
 * Formats a Canvas course into a clean 2-line sidebar display:
 * - primary: concise course code (e.g. "MGMT 1130") or user-defined nickname
 * - secondary: human-readable title stripped of redundant code/section/term prefixes
 */
export function formatSidebarCourseLabel(
  code?: string,
  name?: string
): { primary: string; secondary: string | null } {
  const cleanCode = (code || "").trim();
  const cleanName = (name || "").trim();

  // Extract normalized dept + number like "MGMT1130" or "COMP 2011" -> "MGMT 1130"
  const codeMatch = (cleanCode || cleanName).match(
    /^([A-Za-z]{2,5})\s*-?\s*(\d{3,4}[A-Za-z]?)/
  );
  const formattedCode = codeMatch
    ? `${codeMatch[1].toUpperCase()} ${codeMatch[2].toUpperCase()}`
    : null;

  if (!cleanName) {
    return { primary: formattedCode || cleanCode || "Course", secondary: null };
  }

  // Strip trailing term tags like "(Fall 2026)", "(2025-26 Spring)", "[Fall]"
  let strippedTitle = cleanName
    .replace(
      /\s*[([][^)\]]*(?:20\d{2}|fall|spring|summer|winter|term|sem|l\d+|t\d+)[^)\]]*[)\]]\s*$/gi,
      ""
    )
    .trim();

  // If the name starts with the course code (and optional section like L1/L2/T1), strip it to avoid repeating it
  if (codeMatch) {
    const dept = codeMatch[1];
    const num = codeMatch[2];
    const leadRe = new RegExp(
      // "COMP3111/H" is one course listed under two codes
      `^${dept}\\s*-?\\s*${num}(?:/\\w+)*(?:\\s+(?:L|T|LA|LB|R|S|SEC|LEC|TUT|LAB)\\d*[A-Z]?)?(?:\\s*[-–—:]\\s*|\\s+)`,
      "i"
    );
    if (leadRe.test(strippedTitle)) {
      const rest = strippedTitle.replace(leadRe, "").trim();
      if (rest.length > 0 && !SECTION_TOKEN_RE.test(rest)) {
        return { primary: formattedCode!, secondary: rest };
      }
      // Name was just the code + section (e.g. "MGMT1130 L2")
      return { primary: formattedCode!, secondary: null };
    }
  }

  // If the user gave the course a custom nickname (doesn't start with code), show nickname on line 1 and code on line 2
  if (
    formattedCode &&
    strippedTitle.toUpperCase() !== formattedCode &&
    strippedTitle.replace(/\s+/g, "").toUpperCase() !==
      formattedCode.replace(/\s+/g, "")
  ) {
    return { primary: strippedTitle, secondary: formattedCode };
  }

  return { primary: strippedTitle || formattedCode || "Course", secondary: null };
}

type SubjectIconComponent = React.FC<{ size?: number; strokeWidth?: number }>;

const SUBJECT_RULES: Array<[RegExp, SubjectIconComponent]> = [
  // CS, Data Science, AI, FinTech, ISOM
  [
    /\b(COMP|DSCT|DSAA|DASC|MAIE|FTEC|ISOM|CS|CSCI|CSE|CPSC|DATA|AI|SENG|SE|IT|INFO|CYBR)\d*|\b(computer|software|programming|algorithm|machine learning|data science|data analytics|database|web dev|coding|artificial intelligence|fintech)\b/i,
    Code2,
  ],
  // Electronic & Computer Engineering
  [
    /\b(ELEC|EESM|CPEG|ECE|EE|EECS)\d*|\b(circuit|microprocessor|embedded|hardware|signal|electronics|digital logic|telecommunications)\b/i,
    Cpu,
  ],
  // Mathematics, Financial Math & Statistics
  [
    /\b(MATH|MAFS|MAED|STAT|MTH|AMAT|CALC)\d*|\b(math|mathematics|calculus|algebra|statistics|probability|geometry|discrete|differential)\b/i,
    Calculator,
  ],
  // Finance, Economics, Accounting & Risk Management
  [
    /\b(ECON|FINA|GFIN|ACCT|RMBI|FIN|ACC|QFIN)\d*|\b(economics|finance|financial|accounting|macroeconomics|microeconomics|investment|banking|risk management)\b/i,
    TrendingUp,
  ],
  // Management, Business, Marketing, Entrepreneurship & Tech Management
  [
    /\b(MGMT|SBMT|GBUS|WBBA|MARK|ENTR|FOFB|TEMG|EEMT|EMBA|IMBA|MBAX|DBAP|DBA|MGT|BUS|BUSI|MKT|MBA|OPMT)\d*|\b(management|business|marketing|organization|strategy|entrepreneur|leadership|operations|human resource|family office)\b/i,
    Briefcase,
  ],
  // Energy
  [
    /\b(ENEG)\d*|\b(energy|renewable|power systems)\b/i,
    Zap,
  ],
  // Physics & Biological Physics
  [
    /\b(PHYS|BIPH|PHY|ASTR)\d*|\b(physics|quantum|mechanics|electromagnetism|optics|astronomy|relativity)\b/i,
    Atom,
  ],
  // Chemistry, Chemical/Bio Engineering, Life Science, Biotech & Drug Policy
  [
    /\b(CHEM|CENG|BIEN|LIFS|BIBU|ELBT|DRAP|SCIE|BIOL|BIO|BISC|BMED|MED|NURS|PHAR)\d*|\b(chemistry|chemical|biology|biotechnology|bioengineering|life science|biochemistry|genetics|microbiology|organic|medicine|molecular|drug regulatory)\b/i,
    FlaskConical,
  ],
  // Health & Physical Education
  [
    /\b(HLTH)\d*|\b(health|physical education|wellness|fitness)\b/i,
    HeartPulse,
  ],
  // Psychology & Cognitive Science
  [
    /\b(PSYC|PSY|NEUR|COGS)\d*|\b(psychology|neuroscience|cognitive|behavior|mental)\b/i,
    Brain,
  ],
  // Mechanical, Civil, Aerospace, Industrial & General Engineering
  [
    /\b(MECH|CIVL|AERO|ENGG|IEDA|ENG|MATL|ROBO)\d*|\b(engineering|mechanical|civil|aerospace|robotics|thermodynamics|materials|industrial|decision analytics)\b/i,
    Cog,
  ],
  // Law & Public Policy
  [
    /\b(LEGL|PPOL|LAWS|LAW|ETHC)\d*|\b(law|legal|public policy|ethics|jurisprudence|justice|constitutional)\b/i,
    Scale,
  ],
  // Humanities, Chinese Culture, Social Science, Global China & History
  [
    /\b(HUMA|HMMA|SHSS|SOSC|MGCS|HIST|POLI|GOVT|SOCI|ANTH|PHIL)\d*|\b(humanities|chinese culture|global china|history|politics|political|government|sociology|philosophy|anthropology|social science)\b/i,
    Landmark,
  ],
  // Languages & Business Communication
  [
    /\b(LANG|LABU|ENGL|CHIN|SPAN|FREN|JAPA|KORE|GERM|LING|WRIT|COMM)\d*|\b(language|english|chinese|spanish|french|japanese|writing|communication|linguistics|rhetoric)\b/i,
    Languages,
  ],
  // Music
  [
    /\b(MUSC|MUS)\d*|\b(music|symphony|harmony|composition)\b/i,
    Music,
  ],
  // Integrative Systems & Design, Studio Arts, Machine Creativity & Media
  [
    /\b(ISDN|HART|AMCC|ART|ARTS|DESN|ARCH|FILM|MEDI|VISU|UX|UI)\d*|\b(art|arts|design|architecture|film|media|studio|visual|graphic|photography|creativity)\b/i,
    Palette,
  ],
  // Ocean, Environment, Sustainability & Sustainable Cities
  [
    /\b(ENVR|ENVS|EVNG|EVSM|OCES|EOAS|SUST|DISC|GEOG|EASC)\d*|\b(environment|environmental|climate|geography|earth|ocean|atmospheric|sustainability|sustainable|ecology)\b/i,
    Globe,
  ],
  // Undergraduate / International Research Opportunities
  [
    /\b(UROP|IROP|FYTG)\d*|\b(research opportunities|graduate school)\b/i,
    Microscope,
  ],
  // Common Core, General Education & Interdisciplinary Programs
  [
    /\b(CORE|GNED|AISC|EMIA|IDPO|IIMP|PDEV|SISP)\d*|\b(common core|general education|interdisciplinary|professional development)\b/i,
    Compass,
  ],
];

function pickCourseIcon(code?: string, name?: string): SubjectIconComponent {
  const haystack = `${code ?? ""} ${name ?? ""}`.trim();
  for (const [pattern, Icon] of SUBJECT_RULES) {
    if (pattern.test(haystack)) return Icon;
  }
  return BookOpen;
}

export const CourseGlyph: React.FC<{
  code?: string;
  name?: string;
  color: string;
  size?: number;
}> = ({ code, name, color, size = 18 }) => {
  const radius = size <= 16 ? 4 : size >= 28 ? 8 : size >= 22 ? 6 : 5;
  const iconSize = Math.max(10, Math.round(size * 0.56));
  const Icon = pickCourseIcon(code, name);
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center text-white select-none"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: color,
      }}
    >
      <Icon size={iconSize} strokeWidth={size >= 26 ? 2 : 2.2} />
    </span>
  );
};

export const InitialsAvatar: React.FC<{
  name?: string | null;
  avatarUrl?: string | null;
  color?: string;
  size?: number;
}> = ({ name, avatarUrl, color = "#1f3fa8", size = 22 }) => {
  if (!name && !avatarUrl) {
    return (
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center rounded-full"
        style={{
          width: size,
          height: size,
          border: "1.4px dashed var(--text-3)",
          color: "var(--text-3)",
          fontSize: Math.max(9, Math.round(size * 0.42)),
        }}
      >
        ?
      </span>
    );
  }
  const initials = (name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0])
    .join("")
    .toUpperCase();
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold text-white select-none"
      title={name ?? undefined}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(11, Math.round(size * 0.44)),
        background: color,
      }}
    >
      {avatarUrl ? (
        <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
      ) : (
        initials
      )}
    </span>
  );
};
