
// ==========================================
// ROADGUARD - GHMC MONITORING DASHBOARD
// COMPLETE REPLACEMENT
// ==========================================

const API_URL = "";

// Department display names
const DEPARTMENT_NAMES = {
    road: "Road Maintenance & Repair",
    electricity: "Electrical Department",
    drainage: "Drainage Department",
    unassigned: "GHMC Manual Review"
};


// ==========================================
// 1. HTML ELEMENTS
// ==========================================

const totalTasks = document.getElementById("totalTasks");
const pendingTasks = document.getElementById("pendingTasks");
const progressTasks = document.getElementById("progressTasks");
const completedTasks = document.getElementById("completedTasks");

const electricalCount = document.getElementById("electricalCount");
const drainageCount = document.getElementById("drainageCount");
const roadCount = document.getElementById("roadCount");
const unassignedCount = document.getElementById("unassignedCount");

const taskTableBody = document.getElementById("taskTableBody");
const notificationList = document.getElementById("notificationList");

const departmentFilter = document.getElementById("departmentFilter");
const statusFilter = document.getElementById("statusFilter");
const refreshButton = document.getElementById("refreshButton");

let allTasks = [];


// ==========================================
// 2. AUTHENTICATION
// ==========================================

function loginRedirect() {
    localStorage.removeItem("roadguard_token");
    localStorage.removeItem("roadguard_role");
    localStorage.removeItem("roadguard_user_id");

    window.location.replace(
        "/stakeholder/login.html?role=ghmc_admin"
    );
}

function getAuthHeaders() {
    const token = localStorage.getItem("roadguard_token");
    const role = localStorage.getItem("roadguard_role");

    if (!token || role !== "ghmc_admin") {
        loginRedirect();
        throw new Error("GHMC Admin login required.");
    }

    return {
        Authorization: `Bearer ${token}`
    };
}

function logoutGHMC() {
    loginRedirect();
}

window.addEventListener("storage", function(event) {
    if (
        ["roadguard_token", "roadguard_role", "roadguard_user_id"]
            .includes(event.key)
    ) {
        if (
            event.newValue === null ||
            (event.key === "roadguard_role" &&
             event.newValue !== "ghmc_admin")
        ) {
            loginRedirect();
        }
    }
});

function createLogoutButton() {
    if (document.getElementById("roadguardLogout")) return;

    const button = document.createElement("button");

    button.id = "roadguardLogout";
    button.type = "button";
    button.textContent = "Logout";

    button.style.cssText = `
        position: fixed;
        top: 15px;
        right: 20px;
        z-index: 99999;
        padding: 10px 20px;
        background: #dc2626;
        color: white;
        border: none;
        border-radius: 6px;
        cursor: pointer;
        font-weight: bold;
    `;

    button.addEventListener("click", logoutGHMC);
    document.body.appendChild(button);
}

async function verifyGHMCSession() {
    const headers = getAuthHeaders();

    const response = await fetch("/api/me", {
        method: "GET",
        headers
    });

    if (!response.ok) {
        loginRedirect();
        throw new Error("Please login again.");
    }

    const user = await response.json();

    if (user.role !== "ghmc_admin") {
        loginRedirect();
        throw new Error("GHMC Admin access only.");
    }

    return user;
}


// ==========================================
// 3. FETCH DATA FROM FASTAPI
// ==========================================

async function fetchData(url) {
    const response = await fetch(API_URL + url, {
        method: "GET",
        headers: {
            ...getAuthHeaders(),
            "Content-Type": "application/json"
        }
    });

    if (response.status === 401 || response.status === 403) {
        loginRedirect();
        throw new Error("Session expired or access denied.");
    }

    const data = await response.json();

    if (!response.ok) {
        throw new Error(
            data.detail || "Unable to load dashboard data."
        );
    }

    return data;
}


// ==========================================
// 4. LOAD GHMC DASHBOARD
// ==========================================

async function loadDashboard() {
    try {
        const [summary, taskData] = await Promise.all([
            fetchData("/api/ghmc/summary"),
            fetchData("/api/tasks")
        ]);

        allTasks = Array.isArray(taskData)
            ? taskData
            : (taskData.records || taskData.tasks || []);

        updateOverview(summary);
        updateDepartmentCards(summary);
        renderTasks();
        renderNotifications(allTasks);

    } catch (error) {
        console.error("GHMC Dashboard Error:", error);

        if (taskTableBody) {
            taskTableBody.innerHTML = `
                <tr>
                    <td colspan="6" class="empty-row">
                        Unable to connect to server. Please refresh.
                    </td>
                </tr>
            `;
        }

        if (notificationList) {
            notificationList.innerHTML = `
                <p class="empty-message">
                    Unable to load notifications.
                </p>
            `;
        }
    }
}


// ==========================================
// 5. UPDATE OVERVIEW CARDS
// ==========================================

function updateOverview(summary) {
    const statuses = summary.overall_statuses || {};

    if (totalTasks) {
        totalTasks.textContent = summary.total_tasks ?? 0;
    }

    if (pendingTasks) {
        pendingTasks.textContent = statuses["Pending"] ?? 0;
    }

    if (progressTasks) {
        progressTasks.textContent = statuses["In Progress"] ?? 0;
    }

    // IMPORTANT:
    // Completed + Verified = GHMC Completed count
    // Reopened and Rejected are NOT included.

    const completedCount =
        Number(statuses["Completed"] || 0) +
        Number(statuses["Verified"] || 0);

    if (completedTasks) {
        completedTasks.textContent = completedCount;
    }
}


// ==========================================
// 6. UPDATE DEPARTMENT CARDS
// ==========================================

function updateDepartmentCards(summary) {
    const departments = summary.departments || {};

    if (electricalCount) {
        electricalCount.textContent =
            departments.electricity?.total ?? 0;
    }

    if (drainageCount) {
        drainageCount.textContent =
            departments.drainage?.total ?? 0;
    }

    if (roadCount) {
        roadCount.textContent =
            departments.road?.total ?? 0;
    }

    if (unassignedCount) {
        unassignedCount.textContent =
            summary.unassigned_tasks ?? 0;
    }
}


// ==========================================
// 7. GHMC DISPLAY STATUS
// ==========================================

function getGHMCDisplayStatus(status) {
    // Inspector verified tasks should appear as Completed
    if (status === "Verified") {
        return "Completed";
    }

    return status || "Unknown";
}


// ==========================================
// 8. DISPLAY ALL TASKS
// ==========================================

function renderTasks() {
    if (!taskTableBody) return;

    const selectedDepartment = departmentFilter
        ? departmentFilter.value
        : "";

    const selectedStatus = statusFilter
        ? statusFilter.value
        : "";

    const filteredTasks = allTasks.filter(task => {
        const departmentMatch =
            !selectedDepartment ||
            task.department === selectedDepartment;

        // Completed filter includes Verified tasks too
        const statusMatch =
            !selectedStatus ||
            (
                selectedStatus === "Completed"
                    ? (
                        task.status === "Completed" ||
                        task.status === "Verified"
                    )
                    : task.status === selectedStatus
            );

        return departmentMatch && statusMatch;
    });

    if (filteredTasks.length === 0) {
        taskTableBody.innerHTML = `
            <tr>
                <td colspan="6" class="empty-row">
                    No tasks found.
                </td>
            </tr>
        `;

        return;
    }

    taskTableBody.innerHTML = filteredTasks.map(task => {
        const departmentName =
            DEPARTMENT_NAMES[task.department] || "Unknown";

        const progress = Math.max(
            0,
            Math.min(100, Number(task.progress) || 0)
        );

        const displayStatus =
            getGHMCDisplayStatus(task.status);

        const statusClass = getStatusClass(displayStatus);

        return `
            <tr>
                <td>${escapeHTML(task.location)}</td>

                <td>${escapeHTML(departmentName)}</td>

                <td>${escapeHTML(task.issue_type)}</td>

                <td>${escapeHTML(task.severity)}</td>

                <td>
                    <span class="status-badge ${statusClass}">
                        ${escapeHTML(displayStatus)}
                    </span>
                </td>

                <td class="progress-cell">
                    <div class="progress-track">
                        <div
                            class="progress-fill"
                            style="width: ${progress}%">
                        </div>
                    </div>

                    <small>${progress}%</small>
                </td>
            </tr>
        `;
    }).join("");
}


// ==========================================
// 9. STATUS CSS CLASS
// ==========================================

function getStatusClass(status) {
    return "status-" + String(status || "")
        .toLowerCase()
        .replace(/\s+/g, "-");
}


// ==========================================
// 10. CREATE NOTIFICATIONS FROM TASK HISTORY
// ==========================================

function renderNotifications(tasks) {
    if (!notificationList) return;

    let notifications = [];

    tasks.forEach(task => {
        const history = Array.isArray(task.status_history)
            ? task.status_history
            : [];

        history.forEach(item => {
            const originalStatus = item.new_status || "Updated";

            notifications.push({
                location: task.location || "Unknown location",

                department:
                    DEPARTMENT_NAMES[task.department] || "Unknown",

                // Show Verified as Completed in GHMC
                status: getGHMCDisplayStatus(originalStatus),

                note: item.notes || "",

                changedBy: item.changed_by || "System",

                updated_at: item.created_at
            });
        });
    });

    notifications.sort((a, b) => {
        return new Date(b.updated_at || 0) -
               new Date(a.updated_at || 0);
    });

    notifications = notifications.slice(0, 20);

    if (notifications.length === 0) {
        notificationList.innerHTML = `
            <p class="empty-message">
                No department activity available yet.
            </p>
        `;

        return;
    }

    notificationList.innerHTML = notifications.map(item => {
        return `
            <div class="notification-item">
                <div class="notification-icon">🔔</div>

                <div>
                    <h4>
                        ${escapeHTML(item.department)}
                        - ${escapeHTML(item.status)}
                    </h4>

                    <p>
                        Location: ${escapeHTML(item.location)}
                    </p>

                    <p>
                        ${escapeHTML(item.note)}
                    </p>

                    <p>
                        Updated by: ${escapeHTML(item.changedBy)}
                    </p>

                    <small>
                        ${formatDate(item.updated_at)}
                    </small>
                </div>
            </div>
        `;
    }).join("");
}


// ==========================================
// 11. FORMAT DATE
// ==========================================

function formatDate(value) {
    if (!value) {
        return "Date unavailable";
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Date unavailable";
    }

    return date.toLocaleString();
}


// ==========================================
// 12. SAFE HTML TEXT
// ==========================================

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => {
        const replacements = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        };

        return replacements[character];
    });
}


// ==========================================
// 13. FILTER EVENTS
// ==========================================

if (departmentFilter) {
    departmentFilter.addEventListener("change", renderTasks);
}

if (statusFilter) {
    statusFilter.addEventListener("change", renderTasks);
}


// ==========================================
// 14. REFRESH BUTTON
// ==========================================

if (refreshButton) {
    refreshButton.addEventListener("click", loadDashboard);
}


// ==========================================
// 15. SIDEBAR ACTIVE LINK
// ==========================================

const navLinks = document.querySelectorAll(".nav-link");

navLinks.forEach(link => {
    link.addEventListener("click", () => {
        navLinks.forEach(item => {
            item.classList.remove("active");
        });

        link.classList.add("active");
    });
});


// ==========================================
// 16. START DASHBOARD
// ==========================================

async function initializeGHMCDashboard() {
    try {
        await verifyGHMCSession();

        createLogoutButton();

        await loadDashboard();

    } catch (error) {
        console.error("GHMC authentication error:", error);
    }
}

initializeGHMCDashboard();
