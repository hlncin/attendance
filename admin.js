import { db } from "./firebase.js";
import {
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,

  // Holiday manager
  addDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

console.log("🔥 admin.js loaded (IST production)");

const ADMIN_PIN = "0317";

let EMPLOYEES = [
  "Kiran Barthwal",
  "Jeenat Khan",
  "Rohin Dixit",
  "Kamal Hassain",
  "Bhanu Pratap Singh",
  "Jakir Hossain",
  "Suvimal Saha",
  "Sam Lee",
];

/* ==============================
   🇮🇳 IST 유틸 (UTC+5:30)
================================ */

// IST 기준 오늘 날짜 (YYYY-MM-DD)
function getTodayKeyIST() {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const ist = new Date(utc + 5.5 * 60 * 60 * 1000);

  const y = ist.getFullYear();
  const m = String(ist.getMonth() + 1).padStart(2, "0");
  const d = String(ist.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// Firestore Timestamp → IST 시간 표시
function formatTimeIST(isoStr) {
  if (!isoStr) return "-";
  const date = new Date(isoStr);
  if (isNaN(date.getTime())) return "-";

  const utc = date.getTime() + date.getTimezoneOffset() * 60000;
  const ist = new Date(utc + 5.5 * 60 * 60 * 1000);

  const h = ist.getHours();
  const m = ist.getMinutes();
  const period = h < 12 ? "AM" : "PM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;

  return `${period} ${hour12}:${m.toString().padStart(2, "0")}`;
}

/* ==============================
   🔐 PIN
================================ */

const pinBtn = document.getElementById("pinBtn");
const pinInput = document.getElementById("pinInput");
const pinError = document.getElementById("pinError");
const pinSection = document.getElementById("pinSection");
const adminSection = document.getElementById("adminSection");

window.checkPin = async function () {
  pinError.textContent = "";

  if (pinInput.value === ADMIN_PIN) {
    pinSection.style.display = "none";
    adminSection.style.display = "block";
    await loadEmployeeList();
    await loadTodayAttendance();
    initHolidayAdmin(); // ✅ Holiday 관리자 기능 초기화
  } else {
    pinError.textContent = "PIN이 올바르지 않습니다.";
  }
};

/* ==============================
   👥 직원 목록 (Firestore: config/employees)
================================ */

const EMPLOYEES_DOC_REF = doc(db, "config", "employees");

// Firestore에 저장된 직원 목록을 불러옴. 없으면 기본 목록으로 최초 생성.
async function loadEmployeeList() {
  try {
    const snap = await getDoc(EMPLOYEES_DOC_REF);
    if (snap.exists() && Array.isArray(snap.data().list) && snap.data().list.length > 0) {
      EMPLOYEES = snap.data().list;
    } else {
      await setDoc(EMPLOYEES_DOC_REF, { list: EMPLOYEES }, { merge: true });
    }
  } catch (e) {
    console.error("Failed to load employee list, using default", e);
  }
}

async function saveEmployeeList() {
  await setDoc(EMPLOYEES_DOC_REF, { list: EMPLOYEES }, { merge: true });
}

pinBtn.addEventListener("click", checkPin);
pinInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") checkPin();
});

/* ==============================
   📅 오늘 출석
================================ */

let todayLoadSeq = 0;

async function loadTodayAttendance() {
  // 연속 호출 시 마지막 호출 결과만 화면에 반영 (행 중복 방지)
  const seq = ++todayLoadSeq;
  const todayKey = getTodayKeyIST();
  document.getElementById("title").textContent = `Today's Attendance - ${todayKey}`;

  const tbody = document.getElementById("attendanceTable");

  try {
    let rows = "";
    for (const name of EMPLOYEES) {
      const ref = doc(db, "attendance", todayKey, "records", name);
      const snap = await getDoc(ref);

      const attend =
        snap.exists() && snap.data().attendAt
          ? formatTimeIST(snap.data().attendAt.toDate().toISOString())
          : "-";

      const leave =
        snap.exists() && snap.data().leaveAt
          ? formatTimeIST(snap.data().leaveAt.toDate().toISOString())
          : "-";

      rows += `
        <tr>
          <td>${escapeHtml(name)}</td>
          <td>${escapeHtml(attend)}</td>
          <td>${escapeHtml(leave)}</td>
        </tr>
      `;
    }
    if (seq === todayLoadSeq) tbody.innerHTML = rows;
  } catch (e) {
    console.error(e);
    if (seq !== todayLoadSeq) return;
    tbody.innerHTML = `
      <tr>
        <td colspan="3" style="color:red;">
          Failed to load today's data
        </td>
      </tr>
    `;
  }
}

/* ==============================
   📜 History 토글
================================ */

const toggleBtn = document.getElementById("toggleHistory");
const historySection = document.getElementById("historySection");
const historyPrevBtn = document.getElementById("historyPrevBtn");
const historyNextBtn = document.getElementById("historyNextBtn");
const historyThisMonthBtn = document.getElementById("historyThisMonthBtn");
const historyMonthLabel = document.getElementById("historyMonthLabel");
const historyDownloadBtn = document.getElementById("historyDownloadBtn");

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// IST 기준 오늘의 year/month로 초기화
const { y: todayY, m: todayM } = (() => {
  const key = getTodayKeyIST(); // "YYYY-MM-DD"
  const [y, m] = key.split("-").map(Number);
  return { y, m };
})();

let historyYear = todayY;
let historyMonth = todayM; // 1-12
let historyLoaded = false; // 최소 한 번은 로드했는지

// 다운로드 버튼이 "클릭 즉시" 동기적으로 파일을 저장할 수 있도록
// 화면에 표시 중인 데이터를 캐시해둔다. (비동기 fetch 이후에
// writeFile을 호출하면 Safari 등에서 사용자 제스처로 인정되지 않아
// 다운로드가 조용히 막히는 문제가 있었음)
let historyCache = { key: null, dayResults: null };

if (historyDownloadBtn) historyDownloadBtn.disabled = true;

toggleBtn.addEventListener("click", async () => {
  const open = historySection.style.display === "block";
  historySection.style.display = open ? "none" : "block";
  toggleBtn.textContent = open ? "View more ▼" : "Hide ▲";

  if (!open && !historyLoaded) {
    historyLoaded = true;
    await loadHistoryMonth(historyYear, historyMonth);
  }
});

historyPrevBtn?.addEventListener("click", () => {
  historyMonth -= 1;
  if (historyMonth < 1) {
    historyMonth = 12;
    historyYear -= 1;
  }
  loadHistoryMonth(historyYear, historyMonth);
});

historyNextBtn?.addEventListener("click", () => {
  historyMonth += 1;
  if (historyMonth > 12) {
    historyMonth = 1;
    historyYear += 1;
  }
  loadHistoryMonth(historyYear, historyMonth);
});

historyThisMonthBtn?.addEventListener("click", () => {
  historyYear = todayY;
  historyMonth = todayM;
  loadHistoryMonth(historyYear, historyMonth);
});

historyDownloadBtn?.addEventListener("click", () => {
  exportHistoryMonthToExcel(historyYear, historyMonth);
});

/* ==============================
   📜 History (월 단위 + 병렬 로딩)

   기존 방식: 날짜 30개 x 직원 8명 = 최대 240번의
   개별 getDoc() 요청을 "순차적으로" 기다려서 매우 느렸음.

   개선: 하루치 출근 기록은 records 서브컬렉션 전체를
   getDocs() 한 번으로 가져오고, 날짜들도 Promise.all로
   동시에(병렬로) 로딩함. 또한 "최근 30일" 대신
   선택한 달(月) 하나만 로드해서 데이터량 자체를 줄임.
================================ */

function getMonthDateKeys(year, month) {
  // month: 1-12
  const daysInMonth = new Date(year, month, 0).getDate();
  const todayKey = getTodayKeyIST();

  const isCurrentMonth = year === todayY && month === todayM;
  const lastDay = isCurrentMonth ? Number(todayKey.slice(8, 10)) : daysInMonth;

  const keys = [];
  for (let d = 1; d <= lastDay; d++) {
    keys.push(`${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }
  return keys.reverse(); // 최신 날짜부터
}

async function fetchMonthDayResults(year, month) {
  const dates = getMonthDateKeys(year, month);

  // 날짜별로 records 서브컬렉션 전체를 한 번에(1 query) 가져오고,
  // 모든 날짜를 동시에(병렬) 요청한다.
  return Promise.all(
    dates.map(async (date) => {
      const recordsSnap = await getDocs(collection(db, "attendance", date, "records"));
      const byName = new Map();
      recordsSnap.forEach((docSnap) => byName.set(docSnap.id, docSnap.data()));
      return { date, byName };
    })
  );
}

async function loadHistoryMonth(year, month) {
  const container = document.getElementById("historyContainer");

  if (historyMonthLabel) {
    historyMonthLabel.textContent = `${MONTH_NAMES[month - 1]} ${year}`;
  }

  container.innerHTML = "Loading.";
  if (historyDownloadBtn) historyDownloadBtn.disabled = true;

  try {
    const dayResults = await fetchMonthDayResults(year, month);

    // 다운로드 버튼이 클릭 즉시 동기적으로 파일을 만들 수 있도록 캐시
    historyCache = { key: `${year}-${month}`, dayResults };
    if (historyDownloadBtn) historyDownloadBtn.disabled = false;

    renderHistory(dayResults);
  } catch (e) {
    console.error(e);
    container.innerHTML = `<p style="color:red;">Failed to load history</p>`;
  }
}

// 불러온 기록을 현재 직원 순서(EMPLOYEES)대로 표시
function renderHistory(dayResults) {
  const todayKey = getTodayKeyIST();
  const container = document.getElementById("historyContainer");

  if (dayResults.length === 0) {
    container.innerHTML = "<p>No days in this month yet.</p>";
    return;
  }

  // 기록이 하나도 없는 날은 건너뛰어 목록을 더 짧고 빠르게 표시
  const daysWithData = dayResults.filter(({ byName }) => byName.size > 0);

  if (daysWithData.length === 0) {
    container.innerHTML = "<p>No records for this month.</p>";
    return;
  }

  const parts = daysWithData.map(({ date, byName }) => {
    const isToday = date === todayKey;

    const rows = EMPLOYEES.map((name) => {
      const data = byName.get(name);
      const attend = data?.attendAt ? formatTimeIST(data.attendAt.toDate().toISOString()) : "-";
      const leave = data?.leaveAt ? formatTimeIST(data.leaveAt.toDate().toISOString()) : "-";

      return `
        <tr>
          <td>${escapeHtml(name)}</td>
          <td>${escapeHtml(attend)}</td>
          <td>${escapeHtml(leave)}</td>
        </tr>
      `;
    }).join("");

    return `
      <div class="history-day">
        <h4>${escapeHtml(date)}${isToday ? " (Today)" : ""}</h4>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Attend</th>
              <th>Leave</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  });

  // 한 번에 렌더링 (반복 innerHTML += 로 인한 리플로우 방지)
  container.innerHTML = parts.join("");
}

/* ==============================
   📥 History → Excel 다운로드

   현재 선택된 달(historyYear/historyMonth)의 출퇴근 기록을
   SheetJS(xlsx)로 .xlsx 파일로 만들어 다운로드한다.
   (admin.html에 <script src=".../xlsx.full.min.js"> 로 로드된
   전역 XLSX 객체를 사용)

   ⚠️ 클릭 → await(Firestore 조회) → writeFile 순서로 짜면
   Safari 등 일부 브라우저가 "사용자가 직접 누른 클릭"으로
   인정하지 않아 다운로드를 그냥 무시해버린다.
   그래서 데이터는 History를 불러올 때 미리 캐시해두고,
   버튼 클릭 시에는 await 없이 곧바로 동기적으로
   workbook을 만들어 writeFile을 호출한다.
================================ */

function exportHistoryMonthToExcel(year, month) {
  if (typeof XLSX === "undefined") {
    alert("Excel 라이브러리를 불러오지 못했습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요.");
    return;
  }

  const key = `${year}-${month}`;
  if (historyCache.key !== key || !historyCache.dayResults) {
    alert("데이터를 아직 불러오는 중입니다. 잠시 후 다시 눌러 주세요.");
    return;
  }

  try {
    // 날짜 오름차순으로 정렬 (엑셀에서 위→아래로 시간순 확인하기 편하게)
    const sorted = [...historyCache.dayResults].sort((a, b) => a.date.localeCompare(b.date));

    const sheetRows = [["날짜", "이름", "출근", "퇴근", "상태"]];

    for (const { date, byName } of sorted) {
      for (const name of EMPLOYEES) {
        const data = byName.get(name);
        const attendAt = data?.attendAt ? data.attendAt.toDate().toISOString() : null;
        const leaveAt = data?.leaveAt ? data.leaveAt.toDate().toISOString() : null;

        const attend = attendAt ? formatTimeIST(attendAt) : "";
        const leave = leaveAt ? formatTimeIST(leaveAt) : "";
        const status = attendAt ? (leaveAt ? "출근/퇴근 완료" : "출근 (퇴근 미기록)") : "결근";

        sheetRows.push([date, name, attend, leave, status]);
      }
    }

    if (sheetRows.length === 1) {
      alert("이 달에는 다운로드할 출퇴근 기록이 없습니다.");
      return;
    }

    // aoa_to_sheet은 문자열을 그대로 UTF-8 셀 값으로 넣는다.
    // .xlsx(OOXML)는 내부적으로 항상 UTF-8을 쓰기 때문에
    // 한글이 깨지는 CSV 인코딩 문제와는 무관하다.
    const worksheet = XLSX.utils.aoa_to_sheet(sheetRows);
    worksheet["!cols"] = [
      { wch: 12 }, // 날짜
      { wch: 20 }, // 이름
      { wch: 10 }, // 출근
      { wch: 10 }, // 퇴근
      { wch: 20 }, // 상태
    ];

    const workbook = XLSX.utils.book_new();
    workbook.Props = { Title: `Attendance ${year}-${String(month).padStart(2, "0")}` };

    // 시트명에는 특수문자(: \ / ? * [ ])와 31자 제한이 있어 안전하게 구성
    const sheetName = `${year}-${String(month).padStart(2, "0")}`;
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);

    const fileName = `attendance_${year}-${String(month).padStart(2, "0")}.xlsx`;

    // writeFile을 클릭 핸들러 안에서 동기적으로(=await 없이) 바로 호출해야
    // 브라우저가 사용자 제스처로 인식해서 다운로드 팝업/저장이 막히지 않는다.
    XLSX.writeFile(workbook, fileName, { bookType: "xlsx" });
  } catch (e) {
    console.error(e);
    alert("엑셀 파일 생성에 실패했습니다.");
  }
}

/* ==============================
   🎉 Holiday Manager
   저장 형식:
   holidays 컬렉션
   { name: string, date: "YYYY-MM-DD", year: number, createdAt: serverTimestamp() }
================================ */

const holidaySection = document.getElementById("holidaySection");
const holidayYearEl = document.getElementById("holidayYear");
const holidayRefreshBtn = document.getElementById("holidayRefresh");
const holidayNameEl = document.getElementById("holidayName");
const holidayDateEl = document.getElementById("holidayDate");
const addHolidayBtn = document.getElementById("addHolidayBtn");
const holidayTbody = document.getElementById("holidayTableBody");

let holidayUnsub = null;
let holidayInited = false;

function initHolidayAdmin() {
  if (holidayInited) return;
  holidayInited = true;

  // 기본 year = 올해
  const nowYear = new Date().getFullYear();
  holidayYearEl.value = String(nowYear);

  // Add
  addHolidayBtn.addEventListener("click", async () => {
    const name = (holidayNameEl.value || "").trim();
    const dateStr = (holidayDateEl.value || "").trim(); // YYYY-MM-DD

    if (!name) return;
    if (!dateStr) return;

    const year = Number(dateStr.slice(0, 4));
    if (!Number.isFinite(year)) return;

    try {
      await addDoc(collection(db, "holidays"), {
        name,
        date: dateStr,
        year,
        createdAt: serverTimestamp(),
      });

      holidayNameEl.value = "";
      // date는 유지해도 됨
    } catch (e) {
      console.error(e);
    }
  });

  // Refresh
  holidayRefreshBtn.addEventListener("click", () => {
    const y = Number(holidayYearEl.value);
    subscribeHolidays(Number.isFinite(y) ? y : new Date().getFullYear());
  });

  // year input Enter
  holidayYearEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") holidayRefreshBtn.click();
  });

  // 처음 구독
  subscribeHolidays(nowYear);

  // 섹션이 숨겨져 있어도 구독은 계속 유지(원하면 nav 눌렀을 때만 subscribe 하도록 바꿀 수도 있음)
  holidaySection.style.display = holidaySection.style.display || "none";
}

function subscribeHolidays(year) {
  if (holidayUnsub) holidayUnsub();

  const q = query(
    collection(db, "holidays"),
    where("year", "==", Number(year)),
    orderBy("date", "asc")
  );

  holidayUnsub = onSnapshot(
    q,
    (snap) => {
      holidayTbody.innerHTML = "";

      if (snap.empty) return;

      snap.forEach((docSnap) => {
        const d = docSnap.data();
        const tr = document.createElement("tr");

        tr.innerHTML = `
          <td>${escapeHtml(d.date || "-")}</td>
          <td>${escapeHtml(d.name || "-")}</td>
          <td><button class="btn secondary" data-del="${docSnap.id}">Delete</button></td>
        `;

        tr.querySelector("button").addEventListener("click", async () => {
          try {
            await deleteDoc(doc(db, "holidays", docSnap.id));
          } catch (e) {
            console.error(e);
          }
        });

        holidayTbody.appendChild(tr);
      });
    },
    (err) => {
      console.error(err);
      holidayTbody.innerHTML = `
        <tr><td colspan="3" style="color:red;">Failed to load</td></tr>
      `;
    }
  );
}

/* ==============================
   👥 Employee Manager
================================ */

const employeeSection = document.getElementById("employeeSection");
const newEmployeeInput = document.getElementById("newEmployeeInput");
const addEmployeeBtn = document.getElementById("addEmployeeBtn");
const employeeTbody = document.getElementById("employeeTableBody");

function renderEmployeeSettings() {
  if (!employeeTbody) return;

  if (EMPLOYEES.length === 0) {
    employeeTbody.innerHTML = `<tr><td colspan="2">등록된 직원이 없습니다.</td></tr>`;
    return;
  }

  employeeTbody.innerHTML = EMPLOYEES.map(
    (name) => `
      <tr data-employee="${escapeHtml(name)}">
        <td>
          <div class="employee-name">
            <button type="button" class="drag-handle" title="드래그해서 순서 변경"
              aria-label="${escapeHtml(name)} 순서 변경 (드래그 또는 위/아래 방향키)">
              <span></span><span></span><span></span>
            </button>
            ${escapeHtml(name)}
          </div>
        </td>
        <td><button class="btn secondary" data-del-employee="${escapeHtml(name)}">Delete</button></td>
      </tr>
    `
  ).join("");
}
window.renderEmployeeSettings = renderEmployeeSettings;

async function addEmployee() {
  const name = (newEmployeeInput?.value || "").trim();
  if (!name) {
    alert("직원 이름을 입력해 주세요.");
    return;
  }
  if (EMPLOYEES.includes(name)) {
    alert("이미 등록된 이름입니다.");
    return;
  }

  const previous = EMPLOYEES;
  if (addEmployeeBtn) addEmployeeBtn.disabled = true;
  try {
    EMPLOYEES = [...EMPLOYEES, name];
    await saveEmployeeList();
    newEmployeeInput.value = "";
    renderEmployeeSettings();
    await loadTodayAttendance();
  } catch (e) {
    console.error(e);
    EMPLOYEES = previous;
    alert("직원 추가 중 오류가 발생했습니다.");
  } finally {
    if (addEmployeeBtn) addEmployeeBtn.disabled = false;
  }
}

async function removeEmployee(name) {
  const ok = confirm(
    `"${name}" 직원을 목록에서 제거하시겠습니까?\n체크인 화면과 오늘 출석표에서 더 이상 표시되지 않습니다.\n(과거에 기록된 출석 데이터는 삭제되지 않습니다.)`
  );
  if (!ok) return;

  const previous = EMPLOYEES;
  EMPLOYEES = EMPLOYEES.filter((n) => n !== name);
  try {
    await saveEmployeeList();
    renderEmployeeSettings();
    await loadTodayAttendance();
  } catch (e) {
    console.error(e);
    EMPLOYEES = previous;
    alert("직원 삭제 중 오류가 발생했습니다.");
  }
}

addEmployeeBtn?.addEventListener("click", addEmployee);
newEmployeeInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") addEmployee();
});

employeeTbody?.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-del-employee]");
  if (!btn) return;
  removeEmployee(btn.dataset.delEmployee);
});

/* ==============================
   ↕️ 직원 순서 변경 (드래그 / 방향키)

   Pointer Events를 사용해 마우스와 터치 모두 동작한다.
   끌고 있는 행은 DOM에서 옮기지 않고 이웃 행만 옮긴다.
   (끌고 있는 행을 옮기면 포인터 캡처와 포커스가 풀림)
================================ */

const employeeOrderStatus = document.getElementById("employeeOrderStatus");
let employeeDrag = null; // { row, handle, pointerId, grabOffset }
let savingEmployeeOrder = false;

function moveEmployeeRow(row, direction) {
  const sibling = direction < 0 ? row.previousElementSibling : row.nextElementSibling;
  if (!sibling) return false;
  if (direction < 0) row.after(sibling);
  else row.before(sibling);
  return true;
}

// 화면의 행 순서를 Firestore에 저장. 실패하면 원래 순서로 되돌린다.
async function saveEmployeeOrderFromTable() {
  const next = [...employeeTbody.querySelectorAll("tr[data-employee]")].map(
    (tr) => tr.dataset.employee
  );
  if (next.join("\n") === EMPLOYEES.join("\n")) return;

  const previous = EMPLOYEES;
  EMPLOYEES = next;
  savingEmployeeOrder = true;
  employeeOrderStatus.textContent = "순서 저장 중...";
  try {
    await saveEmployeeList();
    employeeOrderStatus.textContent = "순서가 저장되었습니다.";
    if (historyCache.dayResults) renderHistory(historyCache.dayResults);
    loadTodayAttendance();
  } catch (e) {
    console.error(e);
    EMPLOYEES = previous;
    renderEmployeeSettings();
    employeeOrderStatus.textContent = "";
    alert("순서 저장 중 오류가 발생했습니다. 원래 순서로 되돌립니다.");
  } finally {
    savingEmployeeOrder = false;
  }
}

employeeTbody?.addEventListener("pointerdown", (e) => {
  const handle = e.target.closest(".drag-handle");
  if (!handle || e.button !== 0 || employeeDrag || savingEmployeeOrder) return;

  const row = handle.closest("tr");
  employeeDrag = {
    row,
    handle,
    pointerId: e.pointerId,
    grabOffset: e.clientY - row.getBoundingClientRect().top,
  };
  handle.setPointerCapture(e.pointerId);
  row.classList.add("is-dragging");
});

employeeTbody?.addEventListener("pointermove", (e) => {
  if (!employeeDrag || e.pointerId !== employeeDrag.pointerId) return;
  const { row, grabOffset } = employeeDrag;

  // 화면 위/아래 끝에 가까우면 스크롤
  if (e.clientY < 50) window.scrollBy(0, -12);
  else if (e.clientY > window.innerHeight - 50) window.scrollBy(0, 12);

  const middle = (el) => {
    const r = el.getBoundingClientRect();
    return r.top + r.height / 2;
  };
  while (row.previousElementSibling && e.clientY < middle(row.previousElementSibling)) {
    moveEmployeeRow(row, -1);
  }
  while (row.nextElementSibling && e.clientY > middle(row.nextElementSibling)) {
    moveEmployeeRow(row, 1);
  }

  // 행이 포인터를 따라오게 하되 표 밖으로는 나가지 않게 제한
  row.style.transform = "";
  const rowRect = row.getBoundingClientRect();
  const bodyRect = employeeTbody.getBoundingClientRect();
  const top = Math.min(
    Math.max(e.clientY - grabOffset, bodyRect.top),
    bodyRect.bottom - rowRect.height
  );
  row.style.transform = `translateY(${top - rowRect.top}px)`;
});

function endEmployeeDrag(e, save) {
  if (!employeeDrag || e.pointerId !== employeeDrag.pointerId) return;
  const { row } = employeeDrag;
  employeeDrag = null;
  row.classList.remove("is-dragging");
  row.style.transform = "";
  if (save) saveEmployeeOrderFromTable();
  else renderEmployeeSettings();
}

employeeTbody?.addEventListener("pointerup", (e) => endEmployeeDrag(e, true));
employeeTbody?.addEventListener("pointercancel", (e) => endEmployeeDrag(e, false));

employeeTbody?.addEventListener("keydown", (e) => {
  const handle = e.target.closest(".drag-handle");
  if (!handle || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  e.preventDefault();
  if (employeeDrag || savingEmployeeOrder) return;
  if (moveEmployeeRow(handle.closest("tr"), e.key === "ArrowUp" ? -1 : 1)) {
    saveEmployeeOrderFromTable();
  }
});

/* ==============================
   Utils
================================ */
function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}