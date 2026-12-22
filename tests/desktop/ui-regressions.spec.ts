import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/** A minimal PDF with one line of text per page; `heights` makes pages (0-based) recognizable by shape. */
function makePdf(pages: string[], heights: Record<number, number> = {}): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((text, i) => {
      const content = `BT /F1 36 Tf 60 300 Td (${text}) Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 720 ${heights[i] ?? 540}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((obj, i) => {
    const at = body.length;
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
    return at;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body, "latin1");
}

async function installTauriMock(page: Page, options?: { courseCount?: number; privacy?: boolean }) {
  const courseCount = options?.courseCount ?? 20;
  const privacy = options?.privacy ?? false;

  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("http://127.0.0.1:4173") || url.startsWith("data:") || url.startsWith("blob:")) {
      return route.continue();
    }
    return route.abort();
  });

  await page.addInitScript(
    ({ count, privacyEnabled }) => {
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, "0");
      const dd = String(now.getDate()).padStart(2, "0");
      const todayIso = `${yyyy}-${mm}-${dd}T12:00:00.000Z`;

      if (privacyEnabled) {
        window.localStorage.setItem(
          "canvas-desktop-privacy",
          JSON.stringify({ enabled: true, hideName: true, blurGrades: true, blurCourses: true })
        );
      } else {
        window.localStorage.removeItem("canvas-desktop-privacy");
      }

      const account = {
        id: "acc-pw",
        base_url: "https://alpha.instructure.example",
        user_id: 1,
        user_name: "Alice Example",
        user_email: "alice@alpha.example",
        avatar_url: null,
        auth_mode: "oauth_mobile",
        platform: "android",
        is_active: true,
        created_at: "2026-09-01T00:00:00.000Z",
      };

      const courses = Array.from({ length: count }, (_, idx) => ({
        id: 101 + idx,
        name: `Course ${idx + 1}: Long Synthetic Course Name For Overflow Regression`,
        course_code: `COMP ${2000 + idx * 11}`,
        workflow_state: "available",
        term: { id: 1, name: "Fall 2026" },
        apply_assignment_group_weights: true,
        enrollments: [
          {
            id: 9000 + idx,
            course_id: 101 + idx,
            type: "student",
            enrollment_state: "active",
            computed_current_score: 89.0,
            computed_current_grade: "B+",
          },
        ],
      }));

      const tabsFor = (cid: number) => [
        ...["home", "announcements", "modules", "assignments", "grades", "quizzes", "discussions", "files", "pages", "syllabus", "people"].map(
          (id, i) => ({
            id,
            label: id[0].toUpperCase() + id.slice(1),
            html_url: `/courses/${cid}/${id === "home" ? "" : id}`,
            position: i + 1,
            visibility: "public",
            type: "internal",
            hidden: false,
          })
        ),
        {
          id: "outcomes",
          label: "Hidden Outcomes",
          html_url: `/courses/${cid}/outcomes`,
          position: 12,
          visibility: "admins",
          type: "internal",
          hidden: true,
        },
      ];

      const groups = Array.from({ length: 12 }, (_, idx) => ({
        id: 5000 + idx,
        name: idx === 0 ? "Homework" : `Grading Group ${idx + 1}`,
        position: idx + 1,
        group_weight: idx === 11 ? 12 : 8,
        rules: {},
        assignments: [],
      }));

      const assignments = Array.from({ length: 50 }, (_, idx) => ({
        id: 1001 + idx,
        name: idx === 0 ? "Homework 1: Search Algorithms" : `Assignment ${idx + 1}`,
        due_at: todayIso,
        points_possible: 100,
        assignment_group_id: groups[idx % groups.length].id,
        course_id: 101,
        html_url: `https://alpha.instructure.example/courses/101/assignments/${1001 + idx}`,
        submission_types: ["online_text_entry"],
        published: true,
        lock_at: idx === 49 ? "2026-01-01T00:00:00.000Z" : null,
        submission: {
          id: 20000 + idx,
          assignment_id: 1001 + idx,
          user_id: 1,
          score: idx === 0 ? 89 : idx === 49 ? null : 80,
          workflow_state: idx < 10 ? "graded" : "unsubmitted",
        },
      }));

      const events = Array.from({ length: 5 }, (_, idx) => ({
        id: `ev-${idx + 1}`,
        title: `Event ${idx + 1} Today`,
        description: `<p>Details for event ${idx + 1}</p>`,
        start_at: `${yyyy}-${mm}-${dd}T${String(9 + idx).padStart(2, "0")}:00:00.000Z`,
        location_name: `Room ${100 + idx}`,
        context_code: idx === 1 ? "user_1" : "course_101",
        context_name: idx === 1 ? "Personal" : "COMP 2000",
        type: "event",
      }));

      const folders = [
        { id: 701, name: "course files", full_name: "course files", files_count: 1 },
        { id: 702, name: "Lectures", full_name: "course files/Lectures", files_count: 2 },
        { id: 703, name: "Week 1", full_name: "course files/Lectures/Week 1", files_count: 1 },
      ];

      const files = [
        {
          id: 801,
          folder_id: 702,
          display_name: "Lecture 01 Introduction to Algorithms.pdf",
          filename: "lec01.pdf",
          "content-type": "application/pdf",
          size: 2048000,
          url: "https://alpha.instructure.example/files/801/download",
          updated_at: todayIso,
        },
        {
          id: 802,
          folder_id: 703,
          display_name: "Worksheet 01.pdf",
          filename: "ws01.pdf",
          "content-type": "application/pdf",
          size: 512000,
          url: "https://alpha.instructure.example/files/802/download",
          updated_at: todayIso,
        },
        {
          id: 803,
          folder_id: 702,
          display_name: "Lecture 02 Walkthrough.mp4",
          filename: "lec02.mp4",
          "content-type": "video/mp4",
          size: 48200000,
          url: "https://alpha.instructure.example/files/803/download",
          updated_at: todayIso,
        },
        {
          id: 804,
          folder_id: 702,
          display_name: "Lab 01 Starter Code.zip",
          filename: "lab01.zip",
          "content-type": "application/zip",
          size: 128000,
          url: "https://alpha.instructure.example/files/804/download",
          updated_at: todayIso,
        },
        {
          id: 805,
          folder_id: 702,
          display_name: "Week 02 Slides.pptx",
          filename: "week02.pptx",
          "content-type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          size: 3145728,
          url: "https://alpha.instructure.example/files/805/download",
          updated_at: todayIso,
        },
      ];

      const modules = [
        {
          id: 601,
          name: "Week 1 — Foundations",
          position: 1,
          state: "started",
          items: [
            {
              id: 611,
              module_id: 601,
              position: 1,
              title: "Lecture 01 Slides",
              indent: 0,
              type: "File",
              content_id: 801,
            },
            {
              id: 612,
              module_id: 601,
              position: 2,
              title: "Homework 1: Search Algorithms",
              indent: 0,
              type: "Assignment",
              content_id: 1001,
            },
          ],
        },
      ];

      const topics = [
        [451, "Topic One"],
        [452, "Topic Two"],
        [453, "Closed Topic", true],
      ].map(([id, title, locked]) => ({
        id: id as number,
        title: title as string,
        message: "<p>Opening message</p>",
        html_url: "#",
        posted_at: todayIso,
        author: { id: 90, display_name: "Prof. Lin" },
        read_state: "read",
        unread_count: 0,
        locked: Boolean(locked),
        locked_for_user: Boolean(locked),
      }));

      const conversations = [
        {
          id: 501,
          subject: "Long Conversation Subject For Narrow Window Regression Testing",
          workflow_state: "unread",
          last_message: "Checking lab grading.",
          last_message_at: todayIso,
          message_count: 1,
          starred: false,
          participants: [{ id: 1, name: "Alice" }, { id: 90, name: "Prof. Lin" }],
          messages: [{ id: 1, created_at: todayIso, body: "Hello!", author_id: 90 }],
        },
      ];

      const calls: Array<{ cmd: string; path?: string }> = [];
      (window as unknown as { __TAURI_CALLS__: typeof calls }).__TAURI_CALLS__ = calls;

      const handleInvoke = async (cmd: string, args: Record<string, unknown> = {}) => {
        const path = typeof args.path === "string" ? args.path : undefined;
        calls.push({ cmd, path });

        if (cmd === "list_accounts") return [account];
        if (cmd === "get_active_account") return account;
        if (cmd === "get_last_sync_at") return todayIso;
        if (cmd === "get_notifications") return [];
        if (cmd === "get_settings") {
          return {
            enabled: true,
            paused: false,
            poll_interval_minutes: 5,
            quiet_hours_enabled: false,
            quiet_hours_start: "22:00",
            quiet_hours_end: "08:00",
            minimize_to_tray: true,
            categories: { grades: true, announcements: true, assignments: true, deadlines: true, inbox: true, discussions: true },
            muted_course_ids: [],
          };
        }
        if (cmd === "list_site_credentials") return [];
        if (cmd.startsWith("plugin:event|")) return 1;
        if (cmd.startsWith("plugin:window|")) return false;

        if (cmd === "canvas_get_all_pages") {
          if (path?.includes("/courses/") && path.endsWith("/assignment_groups")) return groups;
          if (path?.includes("/courses/") && path.endsWith("/assignments")) return assignments;
          if (path?.includes("/courses/") && path.endsWith("/folders")) return folders;
          if (path?.includes("/courses/") && path.endsWith("/files")) return files;
          if (path?.includes("/folders/") && path.endsWith("/files")) return files;
          if (path?.includes("/courses/") && path.endsWith("/modules")) return modules;
          if (path?.endsWith("/discussion_topics")) return topics;
          if (path?.includes("/courses")) return courses;
          if (path?.includes("/calendar_events")) {
            const query = Array.isArray(args.query) ? (args.query as Array<[string, string]>) : [];
            const isAssignment = query.some(([k, v]) => k === "type" && v === "assignment");
            return isAssignment ? [] : events;
          }
          if (path?.includes("/conversations")) return conversations;
          if (path?.includes("/missing_submissions")) return [];
          if (path?.includes("/planner/items")) {
            return [
              {
                plannable_id: 1001,
                plannable_type: "assignment",
                course_id: 101,
                context_name: "COMP 2000",
                plannable_date: todayIso,
                plannable: { id: 1001, title: "Homework 1: Search Algorithms", due_at: todayIso },
              },
            ];
          }
          if (path?.includes("/students/submissions")) return [];
          return [];
        }

        if (cmd === "canvas_request") {
          if (path?.includes("/colors")) return { custom_colors: {} };
          if (path?.match(/\/discussion_topics\/\d+\/view$/)) {
            return {
              unread_entries: [],
              participants: [{ id: 91, display_name: "Bob Example" }],
              view: [{ id: 7, user_id: 91, created_at: todayIso, message: "<p>First post</p>", replies: [] }],
            };
          }
          if (path?.match(/\/discussion_topics\/\d+$/)) return topics.find((t) => path.endsWith(`/${t.id}`));
          if (path?.includes("/todo")) return [];
          if (path?.includes("/upcoming_events")) return [];
          if (path?.includes("/unread_count")) return { unread_count: "1" };
          if (path?.includes("/tabs")) {
            const m = path.match(/\/courses\/(\d+)\/tabs/);
            return tabsFor(m ? Number(m[1]) : 101);
          }
          if (path?.match(/\/courses\/(\d+)$/)) {
            const m = path.match(/\/courses\/(\d+)$/);
            const id = m ? Number(m[1]) : 101;
            return courses.find((c) => c.id === id) ?? courses[0];
          }
          if (path?.endsWith("/conversations/501")) return conversations[0];
          return {};
        }

        return null;
      };

      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
        invoke: handleInvoke,
        transformCallback: (cb: unknown) => {
          void cb;
          return 1;
        },
        unregisterCallback: () => {},
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      };
    },
    { count: courseCount, privacyEnabled: privacy }
  );
}

test.describe("Canvas Desktop UI/UX regressions", () => {
  test("cold Dashboard fires 0 tabs & 0 weekly grades calls and shows selected day before courses at 960x640", async ({ page }) => {
    await installTauriMock(page, { courseCount: 10 });
    await page.setViewportSize({ width: 960, height: 640 });
    await page.goto("/");

    await expect(page.getByText("10 active courses")).toBeVisible();
    const calls = await page.evaluate(
      () => (window as unknown as { __TAURI_CALLS__: Array<{ cmd: string; path?: string }> }).__TAURI_CALLS__
    );
    expect(calls.filter((c) => c.path?.includes("/tabs"))).toHaveLength(0);
    expect(calls.filter((c) => c.path?.includes("/students/submissions"))).toHaveLength(0);

    // Compact urgent summary appears above courses at 960x640 before any day is clicked
    const urgentCompact = page.locator(".dashboard-urgent-compact");
    await expect(urgentCompact).toBeVisible();
    const urgentBox = await urgentCompact.boundingBox();
    const initialCoursesBox = await page.locator(".overview-courses").boundingBox();
    expect(urgentBox!.y).toBeLessThan(initialCoursesBox!.y);

    // Click Today cell — compact agenda replaces urgent summary above courses
    const todayBtn = page.locator('.week-cell[data-today="true"]');
    await todayBtn.click();
    const compactAgenda = page.locator(".dashboard-day-compact");
    await expect(compactAgenda).toBeVisible();
    const agendaBox = await compactAgenda.boundingBox();
    const coursesBox = await page.locator(".overview-courses").boundingBox();
    expect(agendaBox!.y).toBeLessThan(coursesBox!.y);
  });

  test("collapsible sidebar keeps global links visible, highlights single active course, and persists resized course sidebar", async ({ page }) => {
    await installTauriMock(page, { courseCount: 20 });
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByText("20 active courses")).toBeVisible();

    const dashBox = await page.getByRole("link", { name: "Dashboard" }).boundingBox();
    expect(dashBox).not.toBeNull();
    expect(dashBox!.y).toBeGreaterThanOrEqual(0);
    expect(dashBox!.y).toBeLessThan(340);

    await page.locator('.shell-courses-list [data-course-id="101"]').click();
    await expect(page.locator('.shell-course-item[data-active="true"]')).toHaveCount(1);
    await expect(page.locator('.shell-courses-list [data-course-id="101"]')).toHaveAttribute("data-active", "true");

    await page.locator('.shell-courses-list [data-course-id="110"]').click();
    await expect(page.locator('.shell-course-item[data-active="true"]')).toHaveCount(1);
    await expect(page.locator('.shell-courses-list [data-course-id="110"]')).toHaveAttribute("data-active", "true");

    // Sections are tabs by default; "[" opens the resizable side panel and is remembered
    await expect(page.locator(".course-compact-strip")).toBeVisible();
    await page.keyboard.press("[");

    // Keyboard resize handle persists width across reload
    const handle = page.getByRole("separator", { name: /Resize sidebar/i });
    await handle.focus();
    await page.keyboard.press("End");
    await page.reload();
    await expect(page.locator("#workspace-sidebar")).toBeVisible();
    const sbBox = await page.locator("#workspace-sidebar").boundingBox();
    expect(Math.round(sbBox!.width)).toBe(340);
  });

  test("every course section is one click away in a narrow window", async ({ page }) => {
    await installTauriMock(page, { courseCount: 2 });
    await page.setViewportSize({ width: 960, height: 640 });
    await page.goto("/courses/101/modules");
    const strip = page.getByRole("navigation", { name: "Course pages" });
    await expect(strip.getByRole("button", { name: "More" })).toHaveCount(0);
    for (const label of ["Home", "Assignments", "Syllabus", "Discussions", "People", "Pages"]) {
      const box = await strip.getByRole("link", { name: label, exact: true }).boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(960);
    }
    await strip.getByRole("link", { name: "Website", exact: true }).click();
    await expect(page).toHaveURL(/\/courses\/101\/website$/);
  });

  for (const section of ["discussions", "announcements"]) {
    test(`a reply written in one of the ${section} is never posted to another`, async ({ page }) => {
      await installTauriMock(page, { courseCount: 1 });
      await page.setViewportSize({ width: 1280, height: 672 });
      await page.goto(`/courses/101/${section}`);
      const editor = page.locator("[contenteditable=true]");
      await page.getByRole("button", { name: /Topic One/ }).click();
      await editor.fill("Draft for one");
      await page.getByRole("button", { name: /Topic Two/ }).click();
      await expect(editor).toHaveText("");
      await editor.fill("Draft for two");
      await page.getByRole("button", { name: "Post reply" }).click();
      await expect(page.getByText("Reply posted.")).toBeVisible();
      const posts = await page.evaluate(() =>
        (window as unknown as { __TAURI_CALLS__: Array<{ path?: string }> }).__TAURI_CALLS__
          .map((c) => c.path ?? "")
          .filter((p) => p.includes("/entries"))
      );
      expect(posts).toHaveLength(1);
      expect(posts[0]).toContain("/discussion_topics/452/");
      await page.getByRole("button", { name: /Topic One/ }).click();
      await expect(editor).toHaveText("Draft for one");
    });
  }

  test("replying names the person, and closed discussions offer no reply", async ({ page }) => {
    await installTauriMock(page, { courseCount: 1 });
    await page.setViewportSize({ width: 1280, height: 672 });
    await page.goto("/courses/101/discussions/451");
    await page.getByRole("button", { name: "Reply", exact: true }).click();
    await expect(page.getByText("Replying to Bob Example")).toBeVisible();
    await expect(page.locator("[contenteditable=true]")).toBeFocused();
    await page.getByRole("button", { name: /Closed Topic/ }).click();
    await expect(page.getByText("This discussion is closed for replies.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reply", exact: true })).toHaveCount(0);
  });

  test("assignments that no longer accept work are marked in the list", async ({ page }) => {
    await installTauriMock(page, { courseCount: 1 });
    await page.setViewportSize({ width: 1280, height: 672 });
    await page.goto("/courses/101/assignments");
    await expect(page.getByRole("button", { name: /Assignment 50.*Closed/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Assignment 49/ })).not.toContainText("Closed");
  });

  test("no horizontal overflow on Files, Grades, and Modules at 960x640 and file actions stay reachable", async ({ page }) => {
    await installTauriMock(page, { courseCount: 2 });
    await page.setViewportSize({ width: 960, height: 640 });

    await page.goto("/courses/101/files");
    await expect(page.getByText("Lecture 01 Introduction to Algorithms.pdf")).toBeVisible();
    const filesOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(filesOverflow).toBe(false);
    const dlBtn = page.getByRole("button", { name: "Download Lecture 01 Introduction to Algorithms.pdf" });
    const dlBox = await dlBtn.boundingBox();
    expect(dlBox).not.toBeNull();
    expect(dlBox!.x + dlBox!.width).toBeLessThanOrEqual(960);

    await page.goto("/courses/101/grades");
    await expect(page.getByText("Homework 1: Search Algorithms")).toBeVisible();
    const gradesOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(gradesOverflow).toBe(false);

    await page.goto("/courses/101/modules");
    await expect(page.getByText("Week 1 — Foundations")).toBeVisible();
    const modulesOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(modulesOverflow).toBe(false);
  });

  test("pressing / focuses search input and g-chords jump across course sections", async ({ page }) => {
    await installTauriMock(page, { courseCount: 2 });
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/courses/101/assignments");
    const filterInput = page.getByLabel("Filter assignments");
    await expect(filterInput).toBeVisible();

    await page.locator("main").focus();
    await page.keyboard.press("/");
    await expect(filterInput).toBeFocused();

    await filterInput.blur();
    await page.keyboard.press("g");
    await page.keyboard.press("g");
    await expect(page).toHaveURL(/\/courses\/101\/grades$/);
  });

  test("no horizontal overflow on Inbox and Assignments at 800x560", async ({ page }) => {
    await installTauriMock(page, { courseCount: 5 });
    await page.setViewportSize({ width: 800, height: 560 });

    await page.goto("/inbox");
    await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
    const inboxOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(inboxOverflow).toBe(false);

    await page.goto("/courses/101/assignments");
    await expect(page.getByText("Homework 1: Search Algorithms")).toBeVisible();
    const asgOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(asgOverflow).toBe(false);
  });

  test("Calendar fits 20 courses at 760x560 and +2 more opens all 5 same-day events", async ({ page }) => {
    await installTauriMock(page, { courseCount: 20 });
    await page.setViewportSize({ width: 760, height: 560 });
    await page.goto("/calendar");

    await expect(page.getByRole("button", { name: /Calendars filter/i })).toBeVisible();
    const moreBtn = page.getByRole("button", { name: /Show all 5 events/i });
    await expect(moreBtn).toBeVisible();
    await moreBtn.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Event 5 Today")).toBeVisible();
  });

  test("Grades table retains usable height with 12 groups and 50 assignments at 960x640", async ({ page }) => {
    await installTauriMock(page, { courseCount: 1 });
    await page.setViewportSize({ width: 960, height: 640 });
    await page.goto("/courses/101/grades");

    await expect(page.getByText("Homework 1: Search Algorithms")).toBeVisible();
    const tableBox = await page.locator("table").boundingBox();
    expect(tableBox).not.toBeNull();
    expect(tableBox!.height).toBeGreaterThan(150);
  });

  test("Privacy Mode masks 89.0% grades on Dashboard", async ({ page }) => {
    await installTauriMock(page, { courseCount: 2, privacy: true });
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");

    await expect(page.getByText("Course 1").first()).toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text).not.toContain("89.0%");
    expect(text).not.toContain("COMP 2000");
  });

  test("course sidebar auto-collapses at 960x640, toggles via [, and stays collapsed in 768-799px range", async ({ page }) => {
    await installTauriMock(page, { courseCount: 3 });
    await page.setViewportSize({ width: 960, height: 640 });
    await page.goto("/courses/101/modules");

    const strip = page.locator(".course-compact-strip");
    // Half-screen 960x640 auto-collapses course sidebar so compact strip reclaims 208px
    await expect(page.locator("#workspace-sidebar")).toBeHidden();
    await expect(strip).toBeVisible();

    // Pressing '[' explicitly opens the course sidebar at 960x640
    await page.keyboard.press("[");
    await expect(page.locator("#workspace-sidebar")).toBeVisible();
    await expect(strip).toBeHidden();

    // Pressing '[' again collapses back to compact strip
    await page.keyboard.press("[");
    await expect(page.locator("#workspace-sidebar")).toBeHidden();
    await expect(strip).toBeVisible();

    // Re-expand and resize into former 768-799px dead zone
    await page.keyboard.press("[");
    await expect(strip).toBeHidden();
    await page.setViewportSize({ width: 780, height: 560 });
    await expect(page.locator("#workspace-sidebar")).toBeHidden();
    await expect(strip).toBeVisible();
  });

  test("Canvas Grades is read-only without What-If inputs and Custom Calculator Add all works at 960x640", async ({ page }) => {
    await installTauriMock(page, { courseCount: 1 });
    await page.setViewportSize({ width: 960, height: 640 });
    await page.goto("/courses/101/grades");

    await expect(page.getByText("Canvas official:")).toBeVisible();
    await expect(page.locator('table input[type="number"]')).toHaveCount(0);

    await page.getByRole("tab", { name: /Custom calculator/i }).click();
    await page.getByRole("button", { name: /Start blank/i }).click();
    await page.getByRole("button", { name: /Add Canvas assignment/i }).click();

    const addAllBtn = page.getByRole("button", { name: /Add all \(50\)/i });
    await expect(addAllBtn).toBeVisible();
    await addAllBtn.click();
    await expect(page.getByRole("button", { name: /All added/i })).toBeDisabled();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    );
    expect(overflow).toBe(false);
  });

  test("Calendar Month/Agenda tabs switch via ArrowRight keyboard navigation", async ({ page }) => {
    await installTauriMock(page, { courseCount: 2 });
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/calendar");

    const monthTab = page.getByRole("tab", { name: "Month" });
    const agendaTab = page.getByRole("tab", { name: "Agenda" });
    await expect(monthTab).toHaveAttribute("aria-selected", "true");

    await monthTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(agendaTab).toHaveAttribute("aria-selected", "true");
    await expect(agendaTab).toBeFocused();
  });

  test("file search reads PDFs and slides, and opens a PDF at the matching page", async ({ page }) => {
    await installTauriMock(page);
    // Stands in for the SQLite index
    await page.addInitScript(() => {
      type Saved = { key: string; version: string; file: unknown; pages: string[] };
      const saved = new Map<string, Saved>();
      (window as unknown as { __INDEXED__: typeof saved }).__INDEXED__ = saved;
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: Function } }).__TAURI_INTERNALS__;
      const base = internals.invoke;
      internals.invoke = async (cmd: string, args: { file: Saved; query: string; path?: string }) => {
        const fileId = args?.path?.match(/\/files\/(\d+)$/)?.[1];
        if (cmd === "canvas_request" && fileId) return saved.get(`file:${fileId}`)?.file;
        if (cmd === "index_course_file") return void saved.set(args.file.key, args.file);
        if (cmd === "list_indexed_files") {
          return [...saved.values()].map((f) => ({
            key: f.key,
            version: f.version,
            file: f.file,
            pageCount: f.pages.length,
            textPages: f.pages.filter((t) => t.trim()).length,
          }));
        }
        if (cmd === "search_course_files") {
          const q = args.query.toLowerCase();
          const hits = [...saved.values()].flatMap((f) =>
            f.pages.flatMap((text, page) =>
              text.toLowerCase().includes(q)
                ? [{ key: f.key, file: f.file, page, snippet: text.replace(new RegExp(q, "i"), "\u0001$&\u0002") }]
                : []
            )
          );
          return { exact: true, truncated: false, hits };
        }
        return base(cmd, args);
      };
    });
    const lecture = makePdf(Array.from({ length: 30 }, (_, i) => (i === 19 ? "Two-level page table" : `Topic ${i + 1}`)), { 4: 480, 19: 360 });
    const scan = makePdf(["", ""]);
    const deck = readFileSync("src/test/fixtures/reordered-slides.pptx");
    await page.route("http://canvas-media.localhost/**", (route) => {
      const url = decodeURIComponent(route.request().url());
      return route.fulfill({
        headers: { "Access-Control-Allow-Origin": "*" },
        body: url.includes("/801/") ? lecture : url.includes("/802/") ? scan : deck,
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/courses/101/files");
    await page.getByRole("link", { name: "Search inside" }).click();
    await page.getByRole("button", { name: "Index this course" }).click();
    await expect(page.getByText("2 searchable files")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("1 file can't be searched")).toBeVisible();

    await page.getByLabel("Search inside course files").fill("page table");
    await expect(page.getByText("2 pages in 2 files")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Slide 2 .*page table/ })).toBeVisible();

    /** Shape (width / height) of the page at the top of the PDF viewer. */
    const topPageShape = () =>
      page.evaluate(() => {
        const stage = document.querySelector(".pdf-annotator-stage");
        const top = stage?.getBoundingClientRect().top ?? 0;
        const shown = Array.from(stage?.querySelectorAll("img") ?? [])
          .map((img) => img.getBoundingClientRect())
          .find((r) => Math.abs(r.top - top) < 24);
        return shown ? Math.round((shown.width / shown.height) * 10) / 10 : null;
      });
    await page.getByRole("button", { name: /^Page 20 / }).click();
    await expect.poll(topPageShape, { timeout: 15_000 }).toBe(2); // page 20

    // The same PDF is already open: it moves instead of reopening
    await page.getByLabel("Search inside course files").fill("topic 5");
    await page.getByRole("button", { name: /^Page 5 / }).click();
    await expect.poll(topPageShape).toBe(1.5); // page 5

    // Reopening restores the last view (page 5) first; the result's page still wins
    await page.getByRole("button", { name: "Close preview" }).click();
    await expect(page.locator(".pdf-annotator-stage")).toHaveCount(0);
    await page.getByLabel("Search inside course files").fill("page table");
    await page.getByRole("button", { name: /^Page 20 / }).click();
    await expect.poll(topPageShape, { timeout: 15_000 }).toBe(2);
  });

  test("unauthenticated Login hides workspace tab bar and shows access token helper", async ({ page }) => {
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith("http://127.0.0.1:4173") || url.startsWith("data:") || url.startsWith("blob:")) {
        return route.continue();
      }
      return route.abort();
    });
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
        invoke: async (cmd: string) => {
          if (cmd === "list_accounts") return [];
          if (cmd === "get_active_account") return null;
          if (cmd === "get_last_sync_at") return null;
          if (cmd.startsWith("plugin:event|")) return 1;
          if (cmd.startsWith("plugin:window|")) return false;
          return null;
        },
        transformCallback: () => 1,
        unregisterCallback: () => {},
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      };
    });
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/login");

    await expect(page.getByRole("heading", { name: "Sign in to Canvas" })).toBeVisible();
    await expect(page.locator(".workspace-tab-bar")).toHaveCount(0);

    await page.getByRole("button", { name: /Use an access token/i }).click();
    await expect(page.getByText(/Approved Integrations/i)).toBeVisible();
  });
});
