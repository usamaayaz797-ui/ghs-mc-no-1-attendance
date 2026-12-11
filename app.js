(() => {
  "use strict";

  const CLASSES = ["ECCE", ...Array.from({ length: 10 }, (_, index) => String(index + 1))];
  const STORAGE_KEY = "ghs-mc-no-1-attendance-v1";
  const STATUSES = ["present", "absent", "leave"];
  const STATUS_LABELS = { present: "Present", absent: "Absent", leave: "Leave" };
  const today = new Date();
  const localDate = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };
  const createId = () => globalThis.crypto?.randomUUID?.() || `student-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const emptyData = () => ({ version: 1, students: [], records: {} });

  function readData() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return emptyData();
      const data = JSON.parse(saved);
      if (data?.version !== 1 || !Array.isArray(data.students) || !data.records || typeof data.records !== "object" || Array.isArray(data.records)) {
        throw new Error("The saved data has an unsupported format.");
      }
      return data;
    } catch (error) {
      console.error("Could not read attendance data:", error);
      throw new Error("Attendance data could not be loaded. Your browser data was left unchanged.");
    }
  }

  let data;
  try {
    data = readData();
  } catch (error) {
    window.addEventListener("DOMContentLoaded", () => showToast(error.message, true), { once: true });
    data = emptyData();
  }

  const $ = (selector) => document.querySelector(selector);
  const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const classLabel = (className) => className === "ECCE" ? "ECCE" : `Class ${className}`;
  const dateLabel = (value, options = { year: "numeric", month: "short", day: "numeric" }) => {
    const [year, month, day] = value.split("-").map(Number);
    return new Intl.DateTimeFormat("en", options).format(new Date(year, month - 1, day));
  };

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (error) {
      console.error("Could not save attendance data:", error);
      showToast("Could not save. Check available browser storage and try again.", true);
      return false;
    }
  }

  let toastTimer;
  function showToast(message, error = false) {
    const toast = $("#toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle("error", error);
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
  }

  function fillClassSelect(select, includeAll = false) {
    select.innerHTML = `${includeAll ? '<option value="all">All classes</option>' : ""}${CLASSES.map((name) => `<option value="${name}">${escapeHtml(classLabel(name))}</option>`).join("")}`;
  }

  const dateInput = $("#attendance-date");
  const classSelect = $("#attendance-class");
  const rosterClassSelect = $("#roster-class");
  const pending = new Map();
  fillClassSelect(classSelect);
  fillClassSelect($("#student-class"));
  fillClassSelect(rosterClassSelect, true);
  fillClassSelect($("#records-class"), true);
  dateInput.value = localDate(today);
  $("#today-label").textContent = new Intl.DateTimeFormat("en", { weekday: "short", year: "numeric", month: "short", day: "numeric" }).format(today);

  function activeStudents(className) {
    return data.students
      .filter((student) => student.active !== false && student.className === className)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }

  function recordFor(date, className) {
    return data.records[date]?.[className] || null;
  }

  function attendanceFor(student, date, className) {
    const key = `${date}|${className}`;
    if (pending.has(key)) return pending.get(key);
    const entry = recordFor(date, className)?.students?.[student.id];
    return STATUSES.includes(entry?.status) ? entry.status : "";
  }

  function renderAttendance() {
    const date = dateInput.value;
    const className = classSelect.value;
    const students = activeStudents(className);
    const tbody = $("#register-body");
    tbody.innerHTML = students.map((student, index) => {
      const status = attendanceFor(student, date, className);
      return `<tr><td>${index + 1}</td><td class="student-name">${escapeHtml(student.name)}</td><td><div class="attendance-options" role="radiogroup" aria-label="Attendance for ${escapeHtml(student.name)}">${STATUSES.map((value) => `<label class="attendance-choice"><input type="radio" name="attendance-${escapeHtml(student.id)}" value="${value}" data-student="${escapeHtml(student.id)}" ${status === value ? "checked" : ""}><span>${STATUS_LABELS[value]}</span></label>`).join("")}</div></td></tr>`;
    }).join("");
    $("#register-empty").hidden = students.length > 0;
    tbody.closest("table").hidden = students.length === 0;
    $("#register-title").textContent = `${classLabel(className)} register`;
    $("#register-caption").textContent = date === localDate(today) ? "Mark the attendance for today." : `Mark the attendance for ${dateLabel(date)}.`;
    $("#register-count").textContent = `${students.length} ${students.length === 1 ? "student" : "students"}`;
    renderSummary(students, date, className);
    $("#save-indicator").textContent = pending.has(`${date}|${className}`) ? "Unsaved changes" : recordFor(date, className) ? "Saved on this device" : "No attendance saved yet";
  }

  function renderSummary(students, date, className) {
    const counts = { present: 0, absent: 0, leave: 0 };
    for (const student of students) {
      const status = attendanceFor(student, date, className);
      if (status) counts[status]++;
    }
    $("#summary-total").textContent = String(students.length);
    $("#summary-present").textContent = String(counts.present);
    $("#summary-absent").textContent = String(counts.absent);
    $("#summary-leave").textContent = String(counts.leave);
  }

  function renderStudents() {
    const className = rosterClassSelect.value;
    const allStudents = data.students.filter((student) => student.className === className)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    const body = $("#students-body");
    body.innerHTML = allStudents.map((student, index) => `<tr><td>${index + 1}</td><td class="student-name">${escapeHtml(student.name)}</td><td>${student.active === false ? '<span class="inactive-label">Inactive</span>' : '<span class="record-pill">Active</span>'}</td><td><button class="row-action" type="button" data-toggle-student="${escapeHtml(student.id)}" aria-label="${student.active === false ? "Reactivate" : "Deactivate"} ${escapeHtml(student.name)}">${student.active === false ? "Reactivate" : "Deactivate"}</button></td></tr>`).join("");
    $("#students-empty").hidden = allStudents.length > 0;
    body.closest("table").hidden = allStudents.length === 0;
    $("#roster-total").textContent = `${allStudents.filter((student) => student.active !== false).length} active / ${allStudents.length} total`;
  }

  function sortedRecords(classFilter = "all") {
    const result = [];
    for (const [date, byClass] of Object.entries(data.records)) {
      for (const [className, record] of Object.entries(byClass || {})) {
        if (classFilter !== "all" && classFilter !== className) continue;
        const entries = Object.values(record?.students || {});
        const counts = { present: 0, absent: 0, leave: 0 };
        entries.forEach((entry) => { if (STATUSES.includes(entry?.status)) counts[entry.status]++; });
        result.push({ date, className, total: entries.length, ...counts });
      }
    }
    return result.sort((a, b) => b.date.localeCompare(a.date) || CLASSES.indexOf(a.className) - CLASSES.indexOf(b.className));
  }

  function renderRecords() {
    const records = sortedRecords($("#records-class").value);
    $("#records-body").innerHTML = records.map((record) => `<tr><td>${escapeHtml(dateLabel(record.date))}</td><td class="student-name">${escapeHtml(classLabel(record.className))}</td><td>${record.total}</td><td>${record.present}</td><td>${record.absent}</td><td>${record.leave}</td><td><button class="record-view" type="button" data-open-record="${escapeHtml(record.date)}" data-open-class="${escapeHtml(record.className)}">Open</button></td></tr>`).join("");
    $("#records-empty").hidden = records.length > 0;
    $("#records-body").closest("table").hidden = records.length === 0;
    $("#records-count").textContent = `${records.length} ${records.length === 1 ? "saved register" : "saved registers"}`;
  }

  function renderAll() {
    renderAttendance();
    renderStudents();
    renderRecords();
  }

  function switchView(name) {
    document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === `view-${name}`));
    document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.view === name));
    $("#breadcrumb-current").textContent = { attendance: "Attendance", students: "Students", records: "Records" }[name];
    if (name === "attendance") renderAttendance();
    if (name === "students") renderStudents();
    if (name === "records") renderRecords();
  }

  document.querySelectorAll(".nav-link").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.view)));
  document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.go)));
  dateInput.addEventListener("change", renderAttendance);
  classSelect.addEventListener("change", renderAttendance);
  rosterClassSelect.addEventListener("change", renderStudents);
  $("#records-class").addEventListener("change", renderRecords);

  $("#register-body").addEventListener("change", (event) => {
    const input = event.target.closest("input[data-student]");
    if (!input) return;
    const key = `${dateInput.value}|${classSelect.value}`;
    const values = pending.get(key) || {};
    values[input.dataset.student] = input.value;
    pending.set(key, values);
    renderAttendance();
  });

  $("#mark-all-present").addEventListener("click", () => {
    const key = `${dateInput.value}|${classSelect.value}`;
    const values = {};
    activeStudents(classSelect.value).forEach((student) => { values[student.id] = "present"; });
    pending.set(key, values);
    renderAttendance();
  });

  $("#save-attendance").addEventListener("click", () => {
    const date = dateInput.value;
    const className = classSelect.value;
    const key = `${date}|${className}`;
    const students = activeStudents(className);
    const existing = recordFor(date, className);
    const changes = pending.get(key) || {};
    const attendance = {};
    for (const student of students) {
      const status = changes[student.id] ?? existing?.students?.[student.id]?.status ?? "";
      if (!STATUSES.includes(status)) {
        showToast(`Mark attendance for ${student.name} before saving.`, true);
        return;
      }
      attendance[student.id] = { name: student.name, status };
    }
    if (!data.records[date]) data.records[date] = {};
    data.records[date][className] = { savedAt: new Date().toISOString(), students: attendance };
    if (!persist()) return;
    pending.delete(key);
    renderAll();
    showToast(`${classLabel(className)} attendance saved for ${dateLabel(date)}.`);
  });

  $("#add-student-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = $("#student-name").value.trim();
    const className = $("#student-class").value;
    if (!name || !CLASSES.includes(className)) return;
    const student = { id: createId(), name, className, active: true };
    data.students.push(student);
    if (!persist()) {
      data.students.pop();
      return;
    }
    event.currentTarget.reset();
    $("#student-class").value = className;
    rosterClassSelect.value = className;
    classSelect.value = className;
    renderAll();
    showToast(`${name} added to ${classLabel(className)}.`);
    $("#student-name").focus();
  });

  $("#students-body").addEventListener("click", (event) => {
    const button = event.target.closest("[data-toggle-student]");
    if (!button) return;
    const student = data.students.find((item) => item.id === button.dataset.toggleStudent);
    if (!student) return;
    const previous = student.active !== false;
    student.active = !previous;
    if (!persist()) {
      student.active = previous;
      return;
    }
    renderAll();
    showToast(`${student.name} ${student.active ? "reactivated" : "deactivated"}. Past attendance records are kept.`);
  });

  $("#records-body").addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-record]");
    if (!button) return;
    dateInput.value = button.dataset.openRecord;
    classSelect.value = button.dataset.openClass;
    switchView("attendance");
  });

  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  $("#export-backup").addEventListener("click", () => {
    download(`ghs-mc-no-1-attendance-backup-${localDate(today)}.json`, JSON.stringify(data, null, 2), "application/json");
    showToast("Backup downloaded.");
  });

  $("#import-backup").addEventListener("click", () => $("#backup-file").click());
  $("#backup-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const validStudents = Array.isArray(parsed?.students) && parsed.students.every((student) => student && typeof student.id === "string" && typeof student.name === "string" && CLASSES.includes(student.className));
      const validRecords = parsed?.records && typeof parsed.records === "object" && !Array.isArray(parsed.records)
        && Object.entries(parsed.records).every(([date, byClass]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && byClass && typeof byClass === "object" && !Array.isArray(byClass)
          && Object.entries(byClass).every(([className, record]) => CLASSES.includes(className) && record?.students && typeof record.students === "object" && !Array.isArray(record.students)
            && Object.values(record.students).every((entry) => entry && typeof entry.name === "string" && STATUSES.includes(entry.status))));
      if (parsed?.version !== 1 || !validStudents || !validRecords) throw new Error("This file is not a valid attendance backup.");
      const previous = data;
      data = { version: 1, students: parsed.students, records: parsed.records };
      if (!persist()) {
        data = previous;
        return;
      }
      pending.clear();
      renderAll();
      showToast("Backup imported. Current browser data was replaced.");
    } catch (error) {
      console.error("Could not import attendance backup:", error);
      showToast(error instanceof SyntaxError ? "Backup file is not valid JSON." : error.message, true);
    }
  });

  function csvCell(value) {
    const text = String(value ?? "");
    return `"${text.replace(/"/g, '""')}"`;
  }
  function exportCsv() {
    const rows = [["Date", "Class", "Student name", "Attendance status"]];
    for (const record of sortedRecords()) {
      for (const entry of Object.values(data.records[record.date][record.className].students || {})) {
        rows.push([record.date, classLabel(record.className), entry.name, STATUS_LABELS[entry.status] || ""]);
      }
    }
    const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
    download(`ghs-mc-no-1-attendance-${localDate(today)}.csv`, csv, "text/csv;charset=utf-8");
  }
  $("#export-csv").addEventListener("click", exportCsv);
  $("#records-export-csv").addEventListener("click", exportCsv);

  renderAll();
})();
