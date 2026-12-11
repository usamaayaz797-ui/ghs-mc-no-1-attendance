(() => {
  "use strict";
  const CLASSES = [
      "ECCE",
      ...Array.from({ length: 10 }, (_, i) => String(i + 1)),
    ],
    STATUSES = ["present", "absent", "leave", "late"],
    LABELS = {
      present: "Present",
      absent: "Absent",
      leave: "Leave",
      late: "Late",
    };
  const STORE = "ghs-attendance-v2",
    CLOUD = "ghs-supabase-config",
    TOKEN = "ghs-staff-session";
  const $ = (s) => document.querySelector(s),
    $$ = (s) => [...document.querySelectorAll(s)],
    esc = (s) =>
      String(s ?? "").replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      );
  const today = () => localDate(new Date()),
    localDate = (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const labelClass = (c) => (c === "ECCE" ? c : `Class ${c}`),
    dateLabel = (
      s,
      opt = { year: "numeric", month: "short", day: "numeric" },
    ) => {
      if (!s) return "—";
      const [y, m, d] = s.split("-").map(Number);
      return new Intl.DateTimeFormat("en", opt).format(new Date(y, m - 1, d));
    };
  const uid = () =>
      crypto.randomUUID?.() ||
      `id-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    whatsappNumber = (value) => {
      let digits = String(value || "").replace(/\D/g, "");
      if (digits.startsWith("00")) digits = digits.slice(2);
      if (digits.startsWith("0")) digits = `92${digits.slice(1)}`;
      return digits;
    };
  const empty = () => ({
    version: 2,
    students: [],
    records: {},
    audit: [],
    holidays: [],
  });
  const cloneData = (value) => JSON.parse(JSON.stringify(value));
  let data = empty(),
    committedData = empty(),
    config =
      JSON.parse(localStorage.getItem(CLOUD) || "null") ||
      (window.SCHOOL_APP_CONFIG?.supabaseUrl &&
      window.SCHOOL_APP_CONFIG?.supabaseAnonKey
        ? {
            url: window.SCHOOL_APP_CONFIG.supabaseUrl,
            key: window.SCHOOL_APP_CONFIG.supabaseAnonKey,
          }
        : null),
    session = JSON.parse(sessionStorage.getItem(TOKEN) || "null"),
    busy = false,
    cloudRevision = 0;
  let calendarCursor = new Date(),
    selectedCalendarDate = today(),
    pending = new Map(),
    toastTimer,
    currentReportRows = [];
  function notify(msg, error = false) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.toggle("error", error);
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
  }
  function fillClasses(el, all = false) {
    el.innerHTML = `${all ? '<option value="all">All classes</option>' : ""}${CLASSES.map((c) => `<option value="${c}">${esc(labelClass(c))}</option>`).join("")}`;
  }
  ["#attendance-class", "#form-class"].forEach((s) => fillClasses($(s)));
  ["#roster-class", "#calendar-class", "#report-class"].forEach((s) =>
    fillClasses($(s), true),
  );
  $("#attendance-date").value = today();
  $("#report-from").value = `${new Date().getFullYear()}-01-01`;
  $("#report-to").value = today();
  $("#holiday-date").value = today();
  function loadLocal() {
    try {
      const raw = localStorage.getItem(STORE);
      if (!raw) return empty();
      const parsed = JSON.parse(raw);
      if (
        !parsed ||
        !Array.isArray(parsed.students) ||
        !parsed.records ||
        typeof parsed.records !== "object"
      )
        throw Error("Invalid saved workspace");
      return { ...empty(), ...parsed };
    } catch (e) {
      console.error(e);
      notify(
        "Saved data could not be loaded. Existing browser data was not changed.",
        true,
      );
      return empty();
    }
  }
  async function cloudRequest(path, options = {}) {
    if (!config?.url || !config?.key || !session?.access_token)
      throw Error("Connect and sign in to Supabase first.");
    const response = await fetch(`${config.url.replace(/\/$/, "")}${path}`, {
      ...options,
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw Error(
        body.message ||
          body.msg ||
          body.error_description ||
          `Cloud request failed (${response.status})`,
      );
    }
    if (response.status === 204) return null;
    return response.json();
  }
  async function cloudLoad() {
    const rows = await cloudRequest(
      "/rest/v1/attendance_app_state?id=eq.school-register&select=data,revision",
    );
    if (rows?.length) {
      data = { ...empty(), ...rows[0].data };
      cloudRevision = Number(rows[0].revision) || 1;
    } else {
      try {
        await cloudRequest("/rest/v1/attendance_app_state", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            id: "school-register",
            data: empty(),
            revision: 1,
          }),
        });
        data = empty();
        cloudRevision = 1;
      } catch (error) {
        if (!error.message.includes("(409)")) throw error;
        const concurrentRows = await cloudRequest(
          "/rest/v1/attendance_app_state?id=eq.school-register&select=data,revision",
        );
        if (!concurrentRows?.length) throw error;
        data = { ...empty(), ...concurrentRows[0].data };
        cloudRevision = Number(concurrentRows[0].revision) || 1;
      }
    }
    committedData = cloneData(data);
  }
  async function persist() {
    try {
      if (config && session) {
        const rows = await cloudRequest(
          `/rest/v1/attendance_app_state?id=eq.school-register&revision=eq.${cloudRevision}`,
          {
            method: "PATCH",
            headers: { Prefer: "return=representation" },
            body: JSON.stringify({
              data,
              revision: cloudRevision + 1,
              updated_at: new Date().toISOString(),
            }),
          },
        );
        if (!rows?.length) {
          await cloudLoad();
          setTimeout(() => window.location.reload(), 250);
          throw Error(
            "A simultaneous staff edit was detected. The latest cloud register is being reloaded; review and retry your change.",
          );
        }
        cloudRevision = Number(rows[0].revision) || cloudRevision + 1;
      }
      if (!config || !session)
        localStorage.setItem(STORE, JSON.stringify(data));
      committedData = cloneData(data);
      return true;
    } catch (e) {
      console.error(e);
      data = cloneData(committedData);
      renderAll();
      notify(`Save failed: ${e.message}`, true);
      return false;
    }
  }
  function activeStudents(c) {
    return data.students
      .filter((s) => s.className === c && s.active !== false)
      .sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      );
  }
  function statusMap(date, c) {
    return data.records?.[date]?.[c]?.students || {};
  }
  function statusFor(s, date, c) {
    return (
      pending.get(`${date}|${c}`)?.[s.id] ??
      statusMap(date, c)[s.id]?.status ??
      ""
    );
  }
  const cloudOn = () => !!(config && session);
  function updateMode() {
    const cloud = cloudOn();
    $("#local-warning").hidden = cloud;
    $("#storage-label").textContent = cloud
      ? "Secure cloud connected"
      : "Local workspace";
    $("#storage-detail").textContent = cloud
      ? session.user?.email || "Authenticated staff"
      : "Only on this device";
    $("#account-button").textContent = cloud
      ? session.user?.email?.[0]?.toUpperCase() || "S"
      : "⚙";
    $("#account-button").title = cloud
      ? `Signed in as ${session.user?.email || "staff"} · Click to sign out`
      : "Open data settings";
  }
  function view(name) {
    if (name === "settings") {
      $$(".view").forEach((v) => v.classList.remove("active"));
      $("#breadcrumb-current").textContent = "Data & security setup";
      $("#view-settings").classList.add("active");
      return;
    }
    $$(".view").forEach((v) =>
      v.classList.toggle("active", v.id === `view-${name}`),
    );
    $$(".nav-link").forEach((v) =>
      v.classList.toggle("active", v.dataset.view === name),
    );
    $("#breadcrumb-current").textContent =
      {
        dashboard: "Dashboard",
        attendance: "Take attendance",
        calendar: "Attendance calendar",
        students: "Students",
        reports: "Reports",
        history: "Change history",
      }[name] || name;
    if (name === "dashboard") renderDashboard();
    if (name === "attendance") renderAttendance();
    if (name === "calendar") renderCalendar();
    if (name === "students") renderStudents();
    if (name === "reports") runReport();
    if (name === "history") renderAudit();
  }
  document.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-view]");
    if (nav) {
      e.preventDefault();
      view(nav.dataset.view);
    }
  });
  function renderDashboard() {
    const d = today(),
      all = data.students.filter((s) => s.active !== false);
    let total = 0,
      counts = { present: 0, absent: 0, leave: 0, late: 0 };
    for (const c of CLASSES) {
      const roster = activeStudents(c),
        entries = statusMap(d, c);
      total += roster.length;
      for (const s of roster)
        if (STATUSES.includes(entries[s.id]?.status))
          counts[entries[s.id].status]++;
    }
    const marked = counts.present + counts.absent + counts.leave + counts.late;
    $("#dashboard-date").textContent = dateLabel(d, {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
    $("#dash-students").textContent = all.length;
    $("#dash-present").textContent = counts.present;
    $("#dash-absent").textContent = counts.absent;
    $("#dash-leave").textContent = counts.leave;
    $("#dash-present-note").textContent = marked
      ? `${Math.round((counts.present / marked) * 100)}% of marked attendance`
      : total
        ? "Attendance not marked"
        : "Add students to get started";
    $("#dashboard-percent").textContent =
      `${marked ? Math.round((counts.present / marked) * 100) : 0}% present`;
    $("#class-chart").innerHTML = CLASSES.map((c) => {
      const roster = activeStudents(c),
        entries = statusMap(d, c),
        p = roster.filter((s) => entries[s.id]?.status === "present").length,
        pct = roster.length ? Math.round((p / roster.length) * 100) : 0;
      return `<div class="chart-row"><span>${esc(labelClass(c))}</span><div class="bar-track"><i style="width:${pct}%"></i></div><b>${p}<small> / ${roster.length}</small></b></div>`;
    }).join("");
    const records = Object.entries(data.records)
      .flatMap(([date, byClass]) =>
        Object.entries(byClass || {}).map(([c, r]) => ({ date, c, r })),
      )
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          CLASSES.indexOf(a.c) - CLASSES.indexOf(b.c),
      )
      .slice(0, 6);
    $("#recent-activity").innerHTML = records.length
      ? records
          .map((x) => {
            const vals = Object.values(x.r.students || {}),
              p = vals.filter((v) => v.status === "present").length;
            return `<div class="activity-row"><span class="activity-icon">✓</span><div><strong>${esc(labelClass(x.c))}</strong><small>${esc(dateLabel(x.date))} · ${p}/${vals.length} present</small></div><button class="text-button" data-open-record="${esc(x.date)}" data-open-class="${esc(x.c)}">Open</button></div>`;
          })
          .join("")
      : '<div class="empty small-empty">No registers saved yet. Start by taking attendance.</div>';
  }
  function renderAttendance() {
    const date = $("#attendance-date").value || today(),
      c = $("#attendance-class").value,
      students = activeStudents(c),
      counts = { present: 0, absent: 0, leave: 0, late: 0 };
    $("#register-title").textContent = `${labelClass(c)} register`;
    $("#register-caption").textContent =
      `${dateLabel(date)} · Attendance can be corrected; every change is audited.`;
    $("#register-count").textContent =
      `${students.length} active ${students.length === 1 ? "student" : "students"}`;
    $("#register-body").innerHTML = students
      .map((s, i) => {
        const st = statusFor(s, date, c);
        if (counts[st] !== undefined) counts[st]++;
        return `<tr><td>${i + 1}</td><td><strong>${esc(s.name)}</strong></td><td>${esc(s.admissionNumber || "—")}</td><td><div class="status-options">${STATUSES.map((v) => `<label class="status-choice ${v} ${st === v ? "chosen" : ""}"><input type="radio" name="att-${esc(s.id)}" value="${v}" data-student="${esc(s.id)}" ${st === v ? "checked" : ""}><span>${LABELS[v]}</span></label>`).join("")}</div></td></tr>`;
      })
      .join("");
    $("#register-empty").hidden = students.length > 0;
    $("#summary-total").textContent = students.length;
    $("#summary-present").textContent = counts.present;
    $("#summary-absent").textContent = counts.absent;
    $("#summary-other").textContent = counts.leave + counts.late;
    $("#save-indicator").textContent = pending.has(`${date}|${c}`)
      ? "Unsaved changes"
      : data.records[date]?.[c]
        ? "Saved · edits available"
        : "Not yet saved";
    renderAbsentees(date, c);
  }
  function renderAbsentees(date, c) {
    const people = activeStudents(c).filter(
      (s) => statusFor(s, date, c) === "absent",
    );
    $("#absent-list").innerHTML = people.length
      ? people
          .map(
            (s) =>
              `<div class="absent-row"><div class="person-avatar">${esc(s.name.trim()[0]?.toUpperCase() || "?")}</div><div class="absent-person"><strong>${esc(s.name)}</strong><small>${esc(labelClass(c))} · ${esc(s.admissionNumber || "No admission number")}</small></div><div class="guardian-contact"><strong>${esc(s.guardianName || "Guardian")}</strong><small>${esc(s.guardianMobile || "No mobile number")}</small></div>${s.guardianMobile ? `<a class="contact-button call" href="tel:${encodeURIComponent(s.guardianMobile)}">Call</a><a class="contact-button whatsapp" target="_blank" rel="noopener noreferrer" href="https://wa.me/${encodeURIComponent(whatsappNumber(s.guardianMobile))}?text=${encodeURIComponent(`Dear Parent/Guardian, your child ${s.name} of ${labelClass(c)} is marked absent today (${dateLabel(date)}). Please contact the school for further information.`)}">WhatsApp</a>` : '<span class="missing-phone">Add guardian phone</span>'}</div>`,
          )
          .join("")
      : '<div class="empty small-empty">Mark students absent to see follow-up contacts here.</div>';
  }
  $("#attendance-date").addEventListener("change", renderAttendance);
  $("#attendance-class").addEventListener("change", renderAttendance);
  $("#register-body").addEventListener("change", (e) => {
    const input = e.target.closest("input[data-student]");
    if (!input) return;
    const key = `${$("#attendance-date").value}|${$("#attendance-class").value}`,
      vals = pending.get(key) || {};
    vals[input.dataset.student] = input.value;
    pending.set(key, vals);
    renderAttendance();
  });
  $("#mark-all-present").addEventListener("click", () => {
    const date = $("#attendance-date").value,
      c = $("#attendance-class").value,
      vals = {};
    activeStudents(c).forEach((s) => (vals[s.id] = "present"));
    pending.set(`${date}|${c}`, vals);
    renderAttendance();
    notify("All active students marked present. Save to record changes.");
  });
  $("#save-attendance").addEventListener("click", async () => {
    if (busy) return;
    const date = $("#attendance-date").value,
      c = $("#attendance-class").value,
      key = `${date}|${c}`,
      students = activeStudents(c),
      old = statusMap(date, c),
      changes = pending.get(key) || {},
      entries = {};
    if (!date) {
      notify("Select an attendance date.", true);
      return;
    }
    for (const s of students) {
      const status = changes[s.id] ?? old[s.id]?.status ?? "";
      if (!STATUSES.includes(status)) {
        notify(`Mark attendance for ${s.name} before saving.`, true);
        return;
      }
      entries[s.id] = {
        name: s.name,
        admissionNumber: s.admissionNumber,
        status,
      };
    }
    for (const [otherClass, record] of Object.entries(
      data.records[date] || {},
    )) {
      if (otherClass === c) continue;
      const duplicate = students.find(
        (student) => record?.students?.[student.id],
      );
      if (duplicate) {
        notify(
          `${duplicate.name} already has attendance recorded in ${labelClass(otherClass)} on this date.`,
          true,
        );
        return;
      }
    }
    const previous = data.records[date]?.[c];
    if (!data.records[date]) data.records[date] = {};
    data.records[date][c] = {
      savedAt: new Date().toISOString(),
      students: entries,
    };
    for (const s of students) {
      const before = previous?.students?.[s.id]?.status || "unmarked",
        after = entries[s.id].status;
      if (before !== after)
        data.audit.unshift({
          id: uid(),
          date,
          className: c,
          studentId: s.id,
          studentName: s.name,
          previousStatus: before,
          newStatus: after,
          changedAt: new Date().toISOString(),
          changedBy: session?.user?.email || "Local workspace user",
        });
    }
    busy = true;
    const ok = await persist();
    busy = false;
    if (!ok) return;
    pending.delete(key);
    renderAttendance();
    renderDashboard();
    renderCalendar();
    notify(`${labelClass(c)} attendance saved for ${dateLabel(date)}.`);
  });
  function renderStudents() {
    const q = $("#student-search").value.trim().toLowerCase(),
      c = $("#roster-class").value,
      filter = $("#roster-status").value;
    const list = data.students
      .filter(
        (s) =>
          (c === "all" || s.className === c) &&
          (filter === "all" ||
            (filter === "active" ? s.active !== false : s.active === false)) &&
          (!q ||
            `${s.name} ${s.admissionNumber} ${s.guardianName}`
              .toLowerCase()
              .includes(q)),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
    $("#students-body").innerHTML = list
      .map(
        (s) =>
          `<tr><td><strong>${esc(s.name)}</strong><small class="subcell">${esc(s.fatherName ? `Father: ${s.fatherName}` : "")}</small></td><td>${esc(s.admissionNumber || "—")}</td><td>${esc(labelClass(s.className))}</td><td>${esc(s.guardianName || "—")}</td><td>${esc(s.guardianMobile || "—")}</td><td><span class="pill ${s.active === false ? "inactive" : "active"}">${s.active === false ? "Inactive" : "Active"}</span></td><td class="row-actions"><button class="text-button" data-edit="${esc(s.id)}">Edit</button><button class="text-button danger" data-deactivate="${esc(s.id)}">${s.active === false ? "Activate" : "Deactivate"}</button></td></tr>`,
      )
      .join("");
    $("#students-empty").hidden = list.length > 0;
    $("#roster-total").textContent =
      `${list.length} shown · ${data.students.filter((s) => s.active !== false).length} active`;
    $("#report-student").innerHTML = data.students
      .map(
        (s) =>
          `<option value="${esc(s.id)}">${esc(s.name)} · ${esc(s.admissionNumber || "")}</option>`,
      )
      .join("");
  }
  ["#roster-class", "#roster-status"].forEach((s) =>
    $(s).addEventListener("change", renderStudents),
  );
  $("#student-search").addEventListener("input", renderStudents);
  function openStudent(student = null) {
    $("#student-form").reset();
    $("#edit-student-id").value = student?.id || "";
    $("#student-dialog-title").textContent = student
      ? "Edit student"
      : "Add student";
    $("#form-name").value = student?.name || "";
    $("#form-admission").value = student?.admissionNumber || "";
    $("#form-class").value = student?.className || "ECCE";
    $("#form-father").value = student?.fatherName || "";
    $("#form-guardian").value = student?.guardianName || "";
    $("#form-mobile").value = student?.guardianMobile || "";
    $("#form-admission-date").value = student?.admissionDate || today();
    $("#form-status").value = student?.active === false ? "inactive" : "active";
    $("#student-dialog").showModal();
  }
  $("#add-student").addEventListener("click", () => openStudent());
  $("#students-body").addEventListener("click", (e) => {
    const edit = e.target.closest("[data-edit]"),
      toggle = e.target.closest("[data-deactivate]");
    if (edit) {
      const s = data.students.find((x) => x.id === edit.dataset.edit);
      if (s) openStudent(s);
    }
    if (toggle) {
      const s = data.students.find((x) => x.id === toggle.dataset.deactivate);
      if (s) {
        if (
          s.active !== false &&
          !confirm(
            `Deactivate ${s.name}? Past attendance history will be retained.`,
          )
        )
          return;
        s.active = s.active === false;
        persist().then((ok) => {
          if (ok) {
            renderStudents();
            renderDashboard();
            notify(`${s.name} ${s.active ? "activated" : "deactivated"}.`);
          }
        });
      }
    }
  });
  $("#student-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = $("#edit-student-id").value,
      admission = $("#form-admission").value.trim();
    if (
      data.students.some(
        (s) =>
          s.admissionNumber?.toLowerCase() === admission.toLowerCase() &&
          s.id !== id,
      )
    ) {
      notify("Admission number must be unique.", true);
      return;
    }
    const mobile = $("#form-mobile").value.trim();
    if (!/^[+\d\s()-]{7,24}$/.test(mobile)) {
      notify("Enter a valid guardian mobile number.", true);
      return;
    }
    const values = {
      name: $("#form-name").value.trim(),
      admissionNumber: admission,
      className: $("#form-class").value,
      fatherName: $("#form-father").value.trim(),
      guardianName: $("#form-guardian").value.trim(),
      guardianMobile: mobile,
      admissionDate: $("#form-admission-date").value,
      active: $("#form-status").value === "active",
    };
    if (!values.name || !values.guardianName || !values.admissionDate) {
      notify("Complete all required fields.", true);
      return;
    }
    if (id) {
      Object.assign(
        data.students.find((s) => s.id === id),
        values,
      );
    } else
      data.students.push({
        id: uid(),
        ...values,
        createdAt: new Date().toISOString(),
      });
    if (await persist()) {
      $("#student-dialog").close();
      $("#roster-class").value = values.className;
      renderStudents();
      renderAttendance();
      renderDashboard();
      notify(
        id ? "Student information updated." : "Student added to the roster.",
      );
    }
  });
  function recordsForClass(date, c) {
    return data.records?.[date]?.[c] || null;
  }
  function renderCalendar() {
    const year = calendarCursor.getFullYear(),
      month = calendarCursor.getMonth(),
      title = new Intl.DateTimeFormat("en", {
        month: "long",
        year: "numeric",
      }).format(calendarCursor);
    $("#calendar-month").textContent = title;
    const first = new Date(year, month, 1).getDay(),
      days = new Date(year, month + 1, 0).getDate(),
      c = $("#calendar-class").value,
      html = [];
    for (let i = 0; i < first; i++)
      html.push('<div class="calendar-cell blank"></div>');
    for (let day = 1; day <= days; day++) {
      const date = localDate(new Date(year, month, day)),
        holiday = data.holidays.find((h) => h.date === date),
        weekend = [0, 6].includes(new Date(year, month, day).getDay()),
        record =
          c === "all"
            ? CLASSES.map((cl) => recordsForClass(date, cl)).filter(Boolean)
            : [recordsForClass(date, c)].filter(Boolean),
        counts = { present: 0, absent: 0, leave: 0, late: 0 };
      record.forEach((r) =>
        Object.values(r.students || {}).forEach((x) => {
          if (counts[x.status] !== undefined) counts[x.status]++;
        }),
      );
      const has = record.length > 0,
        selected = date === selectedCalendarDate;
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      html.push(
        `<button class="calendar-cell ${selected ? "selected" : ""} ${weekend ? "weekend" : ""} ${holiday ? "holiday" : ""} ${date === today() ? "today" : ""}" data-date="${date}" aria-label="${dateLabel(date)}${holiday ? `, ${esc(holiday.name)}` : ""}"><span class="day-number">${day}</span>${holiday ? `<small class="holiday-name">${esc(holiday.name)}</small>` : has ? `<div class="day-dots">${STATUSES.map((s) => (counts[s] ? `<i class="${s}" title="${LABELS[s]}: ${counts[s]}"></i>` : "")).join("")}</div><small class="day-count">${counts.present}P · ${counts.absent}A</small>` : weekend ? '<small class="weekend-label">Weekend</small>' : ""}</button>`,
      );
    }
    $("#calendar-days").innerHTML = html.join("");
    renderDayDetail(selectedCalendarDate);
  }
  function renderDayDetail(date) {
    $("#day-detail-title").textContent = dateLabel(date, {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
    const c = $("#calendar-class").value,
      classes = c === "all" ? CLASSES : [c];
    let totals = { present: 0, absent: 0, leave: 0, late: 0 },
      registers = 0;
    classes.forEach((cl) => {
      const r = recordsForClass(date, cl);
      if (!r) return;
      registers++;
      Object.values(r.students || {}).forEach((x) => {
        if (totals[x.status] !== undefined) totals[x.status]++;
      });
    });
    const holiday = data.holidays.find((h) => h.date === date);
    $("#day-detail-caption").textContent = holiday
      ? `School holiday · ${holiday.name}`
      : registers
        ? `${registers} class register${registers === 1 ? "" : "s"} saved`
        : "No attendance saved for this day";
    $("#day-detail-body").innerHTML = registers
      ? `<div class="day-stats">${STATUSES.map((s) => `<div class="day-stat"><span>${LABELS[s]}</span><b>${totals[s]}</b></div>`).join("")}</div>${classes
          .filter((cl) => recordsForClass(date, cl))
          .map((cl) => {
            const vals = Object.values(
                recordsForClass(date, cl).students || {},
              ),
              counts = { present: 0, absent: 0, leave: 0, late: 0 };
            vals.forEach((x) => counts[x.status]++);
            return `<div class="day-class-row"><strong>${esc(labelClass(cl))}</strong><span>${counts.present} present · ${counts.absent} absent · ${counts.leave} leave · ${counts.late} late</span><button class="text-button" data-open-record="${date}" data-open-class="${cl}">Open</button></div>`;
          })
          .join("")}`
      : '<div class="empty small-empty">Select another day or use the button below to start a register.</div>';
    $("#open-selected-date").disabled = !!holiday && !registers;
  }
  $("#calendar-days").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-date]");
    if (!btn) return;
    selectedCalendarDate = btn.dataset.date;
    renderCalendar();
  });
  $("#calendar-class").addEventListener("change", renderCalendar);
  $("#prev-month").addEventListener("click", () => {
    calendarCursor = new Date(
      calendarCursor.getFullYear(),
      calendarCursor.getMonth() - 1,
      1,
    );
    renderCalendar();
  });
  $("#next-month").addEventListener("click", () => {
    calendarCursor = new Date(
      calendarCursor.getFullYear(),
      calendarCursor.getMonth() + 1,
      1,
    );
    renderCalendar();
  });
  $("#current-month").addEventListener("click", () => {
    calendarCursor = new Date();
    selectedCalendarDate = today();
    renderCalendar();
  });
  $("#open-selected-date").addEventListener("click", () => {
    $("#attendance-date").value = selectedCalendarDate;
    const c = $("#calendar-class").value;
    if (c !== "all") $("#attendance-class").value = c;
    view("attendance");
  });
  $("#add-holiday").addEventListener("click", () =>
    $("#holiday-dialog").showModal(),
  );
  $("#holiday-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const date = $("#holiday-date").value,
      name = $("#holiday-name").value.trim();
    if (!date || !name) return;
    const existing = data.holidays.find((h) => h.date === date);
    if (existing) existing.name = name;
    else data.holidays.push({ date, name });
    if (await persist()) {
      $("#holiday-dialog").close();
      renderCalendar();
      notify("School holiday saved.");
    }
  });
  $$("[data-close-dialog]").forEach((b) =>
    b.addEventListener("click", () => b.closest("dialog").close()),
  );
  function sortedRows() {
    return Object.entries(data.records || {})
      .flatMap(([date, byClass]) =>
        Object.entries(byClass || {}).flatMap(([c, r]) =>
          Object.entries(r.students || {}).map(([id, x]) => ({
            date,
            className: c,
            id,
            ...x,
            student: data.students.find((s) => s.id === id),
          })),
        ),
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  function runReport() {
    const type = $("#report-type").value,
      from = $("#report-from").value,
      to = $("#report-to").value,
      c = $("#report-class").value,
      sid = $("#report-student").value;
    $("#report-student-wrap").hidden = type !== "student";
    let rows = sortedRows().filter(
      (r) =>
        (c === "all" || r.className === c) && r.date >= from && r.date <= to,
    );
    if (type === "daily") rows = rows.filter((r) => r.date === to);
    if (type === "monthly")
      rows = rows.filter((r) => r.date.slice(0, 7) === to.slice(0, 7));
    if (type === "yearly")
      rows = rows.filter((r) => r.date.slice(0, 4) === to.slice(0, 4));
    if (type === "student") rows = rows.filter((r) => r.id === sid);
    if (type === "absent") rows = rows.filter((r) => r.status === "absent");
    currentReportRows = rows;
    const summary = { present: 0, absent: 0, leave: 0, late: 0 };
    rows.forEach((r) => summary[r.status]++);
    const pct = rows.length
      ? Math.round((summary.present / rows.length) * 100)
      : 0;
    $("#report-summary").innerHTML =
      `<div class="report-kpi"><small>RECORDS</small><strong>${rows.length}</strong></div>${STATUSES.map((st) => `<div class="report-kpi"><small>${LABELS[st].toUpperCase()}</small><strong>${summary[st]}</strong></div>`).join("")}<div class="report-kpi"><small>PRESENT RATE</small><strong>${pct}%</strong></div>`;
    $("#report-caption").textContent =
      `${rows.length} student attendance record${rows.length === 1 ? "" : "s"} · ${from ? dateLabel(from) : "All dates"} to ${to ? dateLabel(to) : "today"}`;
    $("#report-head").innerHTML =
      "<tr><th>DATE</th><th>STUDENT</th><th>ADMISSION NO.</th><th>CLASS</th><th>STATUS</th><th>ATTENDANCE %*</th></tr>";
    const countsByStudent = {};
    rows.forEach((r) => {
      const x = countsByStudent[r.id] || { p: 0, n: 0 };
      x.n++;
      if (r.status === "present") x.p++;
      countsByStudent[r.id] = x;
    });
    $("#report-body").innerHTML = rows
      .map((r) => {
        const x = countsByStudent[r.id],
          percentage = x?.n ? Math.round((x.p / x.n) * 100) : 0;
        return `<tr><td>${esc(dateLabel(r.date))}</td><td><strong>${esc(r.student?.name || r.name)}</strong></td><td>${esc(r.student?.admissionNumber || r.admissionNumber || "—")}</td><td>${esc(labelClass(r.className))}</td><td><span class="pill ${r.status}">${LABELS[r.status]}</span></td><td>${percentage}%</td></tr>`;
      })
      .join("");
    $("#report-empty").hidden = rows.length > 0;
  }
  $("#run-report").addEventListener("click", runReport);
  ["#report-type", "#report-class", "#report-to", "#report-student"].forEach(
    (s) =>
      $(s).addEventListener("change", () => {
        if (s === "#report-type") {
          $("#report-student-wrap").hidden = $(s).value !== "student";
        }
        runReport();
      }),
  );
  function csvCell(v) {
    return `"${String(v ?? "").replace(/"/g, '""')}"`;
  }
  function download(name, content, type) {
    const blob = new Blob([content], { type }),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $("#report-export").addEventListener("click", () => {
    const csv = [
      ["Date", "Student", "Admission number", "Class", "Status"],
      ...currentReportRows.map((r) => [
        r.date,
        r.student?.name || r.name,
        r.student?.admissionNumber || r.admissionNumber,
        labelClass(r.className),
        LABELS[r.status],
      ]),
    ]
      .map((r) => r.map(csvCell).join(","))
      .join("\r\n");
    download(
      `attendance-report-${today()}.csv`,
      `\uFEFF${csv}`,
      "text/csv;charset=utf-8",
    );
    notify("Report CSV downloaded.");
  });
  $("#report-print").addEventListener("click", () => window.print());
  function renderAudit() {
    const rows = data.audit || [];
    $("#audit-body").innerHTML = rows
      .map(
        (a) =>
          `<tr><td>${esc(new Date(a.changedAt).toLocaleString())}</td><td>${esc(dateLabel(a.date))}<small class="subcell">${esc(labelClass(a.className))}</small></td><td>${esc(a.studentName)}</td><td><span class="pill ${a.previousStatus}">${esc(a.previousStatus)}</span> → <span class="pill ${a.newStatus}">${esc(a.newStatus)}</span></td><td>${esc(a.changedBy || "Staff")}</td></tr>`,
      )
      .join("");
    $("#audit-empty").hidden = rows.length > 0;
  }
  function validBackup(p) {
    return (
      p &&
      [1, 2].includes(p.version) &&
      Array.isArray(p.students) &&
      p.records &&
      typeof p.records === "object" &&
      !Array.isArray(p.records) &&
      p.students.every(
        (s) =>
          s &&
          typeof s.id === "string" &&
          typeof s.name === "string" &&
          CLASSES.includes(s.className),
      ) &&
      Object.entries(p.records).every(
        ([d, bc]) =>
          /^\d{4}-\d{2}-\d{2}$/.test(d) &&
          bc &&
          typeof bc === "object" &&
          Object.entries(bc).every(
            ([c, r]) =>
              CLASSES.includes(c) &&
              r?.students &&
              Object.values(r.students).every((x) =>
                STATUSES.includes(x.status),
              ),
          ),
      )
    );
  }
  function exportBackup() {
    download(
      `ghs-mc-no-1-backup-${today()}.json`,
      JSON.stringify(data, null, 2),
      "application/json",
    );
    notify("Backup exported. Keep it in a secure location.");
  }
  $("#export-backup").addEventListener("click", exportBackup);
  $("#settings-export").addEventListener("click", exportBackup);
  ["#import-backup", "#settings-import"].forEach((s) =>
    $(s).addEventListener("click", () => $("#backup-file").click()),
  );
  $("#backup-file").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const p = JSON.parse(await f.text());
      if (!validBackup(p)) throw Error("Backup format is invalid.");
      if (!confirm("Restore this backup? Current records will be replaced."))
        return;
      data = { ...empty(), ...p, version: 2 };
      if (await persist()) {
        pending.clear();
        renderAll();
        notify("Backup restored.");
      }
    } catch (err) {
      notify(err.message || "Could not read backup.", true);
    }
  });
  $("#settings-backup-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const dt = new DataTransfer();
    dt.items.add(file);
    $("#backup-file").files = dt.files;
    $("#backup-file").dispatchEvent(new Event("change"));
  });
  $("#export-csv").addEventListener("click", () => $("#report-export").click());
  document.body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-open-record]");
    if (b) {
      $("#attendance-date").value = b.dataset.openRecord;
      $("#attendance-class").value = b.dataset.openClass;
      view("attendance");
    }
  });
  $("#account-button").addEventListener("click", async () => {
    if (cloudOn()) {
      if (!confirm(`Sign out ${session.user?.email || "staff"}?`)) return;
      try {
        await fetch(`${config.url}/auth/v1/logout`, {
          method: "POST",
          headers: {
            apikey: config.key,
            Authorization: `Bearer ${session.access_token}`,
          },
        });
      } catch {}
      session = null;
      sessionStorage.removeItem(TOKEN);
      data = empty();
      committedData = empty();
      pending.clear();
      $("#login-password").value = "";
      renderAll();
      $("#login-screen").hidden = false;
      $("#app-shell").classList.add("blurred");
      updateMode();
    } else view("settings");
  });
  function showLogin() {
    if (config) {
      $("#login-screen").hidden = false;
      $("#app-shell").classList.add("blurred");
    } else {
      $("#login-screen").hidden = true;
      $("#app-shell").classList.remove("blurred");
    }
  }
  async function signIn(email, password) {
    const r = await fetch(
      `${config.url.replace(/\/$/, "")}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        headers: { apikey: config.key, "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      },
    );
    const result = await r.json();
    if (!r.ok) throw Error(result.msg || result.message || "Sign in failed.");
    const role = result.user?.app_metadata?.school_role;
    if (!["admin", "attendance_staff"].includes(role))
      throw Error(
        "This account is not assigned an authorized school staff role. Ask your administrator to grant admin or attendance_staff access.",
      );
    session = {
      access_token: result.access_token,
      refresh_token: result.refresh_token,
      user: result.user,
    };
    sessionStorage.setItem(TOKEN, JSON.stringify(session));
  }
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#login-error").textContent = "";
    const button = e.currentTarget.querySelector("button");
    button.disabled = true;
    try {
      await signIn($("#login-email").value, $("#login-password").value);
      await cloudLoad();
      $("#login-screen").hidden = true;
      $("#app-shell").classList.remove("blurred");
      updateMode();
      renderAll();
      notify("Signed in. Cloud records loaded.");
    } catch (err) {
      session = null;
      sessionStorage.removeItem(TOKEN);
      $("#login-error").textContent = err.message;
    } finally {
      button.disabled = false;
    }
  });
  $("#connect-cloud").addEventListener("click", () => {
    const url = $("#supabase-url").value.trim().replace(/\/$/, ""),
      key = $("#supabase-key").value.trim();
    if (!/^https:\/\/[\w.-]+\.supabase\.co$/.test(url) || !key) {
      notify(
        "Enter a valid Supabase project URL and publishable anon key.",
        true,
      );
      return;
    }
    config = { url, key };
    localStorage.setItem(CLOUD, JSON.stringify(config));
    session = null;
    sessionStorage.removeItem(TOKEN);
    data = empty();
    committedData = empty();
    pending.clear();
    renderAll();
    showLogin();
    $("#login-email").focus();
  });
  $("#disconnect-cloud").addEventListener("click", () => {
    if (
      !confirm(
        "Disconnect cloud mode? Cloud records will remain in Supabase; this browser will show its local workspace.",
      )
    )
      return;
    config = null;
    session = null;
    localStorage.removeItem(CLOUD);
    sessionStorage.removeItem(TOKEN);
    data = loadLocal();
    committedData = cloneData(data);
    updateMode();
    showLogin();
    renderAll();
    notify("Cloud disconnected. Local workspace is active.");
  });
  function renderAll() {
    renderDashboard();
    renderAttendance();
    renderCalendar();
    renderStudents();
    runReport();
    renderAudit();
    updateMode();
  }
  async function init() {
    const d = new Date();
    $("#today-label").textContent = new Intl.DateTimeFormat("en", {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(d);
    if (config) {
      data = empty();
      if (session) {
        try {
          await cloudLoad();
          showLogin();
        } catch (e) {
          session = null;
          sessionStorage.removeItem(TOKEN);
          showLogin();
          $("#login-error").textContent =
            `Session expired or cloud unavailable. Sign in again (${e.message}).`;
        }
      } else showLogin();
    } else {
      data = loadLocal();
      committedData = cloneData(data);
      showLogin();
    }
    renderAll();
  }
  init();
})();
