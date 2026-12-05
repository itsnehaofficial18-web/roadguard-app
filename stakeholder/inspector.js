
// ========================================
// ROADGUARD - FIELD INSPECTOR
// COMPLETE REPLACEMENT
// ========================================

// ========================================
// 1. HTML ELEMENT REFERENCES
// ========================================

const API_URL = "";

const inspectionForm = document.getElementById("inspectionForm");
const statusMessage = document.getElementById("status");
const recordsContainer = document.getElementById("records");

const verificationTasks = document.getElementById("verificationTasks");

const refreshButton = document.getElementById("refresh");
const refreshTasksButton = document.getElementById("refreshTasks");

let allInspectorTasks = [];
let previousRejectionCount = null;


// ========================================
// 2. AUTHENTICATION
// ========================================

function loginRedirect() {
    localStorage.removeItem("roadguard_token");
    localStorage.removeItem("roadguard_role");
    localStorage.removeItem("roadguard_user_id");

    window.location.replace(
        "/stakeholder/login.html?role=inspector"
    );
}

function getAuthHeaders() {
    const token = localStorage.getItem("roadguard_token");
    const role = localStorage.getItem("roadguard_role");

    if (!token || role !== "inspector") {
        loginRedirect();
        throw new Error("Inspector login required.");
    }

    return {
        Authorization: `Bearer ${token}`
    };
}

function logoutInspector() {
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
             event.newValue !== "inspector")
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

    button.addEventListener("click", logoutInspector);

    document.body.appendChild(button);
}

async function verifyInspectorSession() {
    const response = await fetch(`${API_URL}/api/me`, {
        method: "GET",
        headers: getAuthHeaders()
    });

    if (!response.ok) {
        loginRedirect();
        throw new Error("Please login again.");
    }

    const user = await response.json();

    if (user.role !== "inspector") {
        loginRedirect();
        throw new Error("Inspector access only.");
    }

    return user;
}

async function authenticatedFetch(url, options = {}) {
    const headers = {
        ...getAuthHeaders(),
        ...(options.headers || {})
    };

    const response = await fetch(url, {
        ...options,
        headers
    });

    if (response.status === 401 || response.status === 403) {
        loginRedirect();
        throw new Error("Session expired. Please login again.");
    }

    return response;
}


// ========================================
// 3. COMMON HELPERS
// ========================================

function showStatus(message, success = true) {
    if (!statusMessage) return;

    statusMessage.textContent = message;

    statusMessage.style.color = success
        ? "#16a34a"
        : "#dc2626";
}

async function readResponse(response) {
    const text = await response.text();

    let data = {};

    try {
        data = text ? JSON.parse(text) : {};
    } catch {
        throw new Error("Server returned an invalid response.");
    }

    if (!response.ok) {
        throw new Error(
            data.detail ||
            data.message ||
            "Something went wrong."
        );
    }

    return data;
}

function createElement(tag, className, text) {
    const element = document.createElement(tag);

    if (className) {
        element.className = className;
    }

    if (text !== undefined && text !== null) {
        element.textContent = text;
    }

    return element;
}

function formatDate(value) {
    if (!value) return "Date unavailable";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return String(value);
    }

    return date.toLocaleString();
}

function getTaskId(task) {
    return task.id ?? task.task_id ?? task.department_task_id;
}

function getTaskDepartment(task) {
    return task.department_name ||
        task.department ||
        "Department";
}

function getTaskHistory(task) {
    return Array.isArray(task.status_history)
        ? task.status_history
        : [];
}

function getTaskPhotoURL(photo) {
    if (!photo) return "";

    if (/^https?:\/\//i.test(photo)) {
        return photo;
    }

    return `${API_URL}${photo.startsWith("/") ? "" : "/"}${photo}`;
}


// ========================================
// 4. CREATE ADDITIONAL PANELS
// ========================================

function createInspectorPanels() {
    const grid = document.querySelector(".grid");

    if (!grid) return;

    // VERIFIED TASKS PANEL

    if (!document.getElementById("verifiedTasksPanel")) {
        const panel = createElement("section", "card");
        panel.id = "verifiedTasksPanel";

        const header = createElement("div", "listhead");

        const heading = createElement(
            "h2",
            "",
            "Verified Tasks History"
        );

        const refresh = createElement(
            "button",
            "",
            "Refresh Verified"
        );

        refresh.type = "button";

        header.append(heading, refresh);

        const description = createElement(
            "p",
            "",
            "Tasks verified by this Inspector."
        );

        const list = createElement("div");
        list.id = "verifiedTasks";

        panel.append(header, description, list);
        grid.appendChild(panel);

        refresh.addEventListener("click", loadInspectorTasks);
    }

    // REJECTION NOTIFICATIONS PANEL

    if (!document.getElementById("rejectionNotificationsPanel")) {
        const panel = createElement("section", "card");
        panel.id = "rejectionNotificationsPanel";

        const header = createElement("div", "listhead");

        const heading = createElement(
            "h2",
            "",
            "Department Rejection Notifications"
        );

        const count = createElement(
            "span",
            "notification-count",
            "0"
        );

        count.id = "rejectionCount";

        header.append(heading, count);

        const description = createElement(
            "p",
            "",
            "Rejections for inspections assigned to your account."
        );

        const list = createElement("div");
        list.id = "rejectionNotifications";

        panel.append(header, description, list);
        grid.appendChild(panel);
    }
}


// ========================================
// 5. LOAD INSPECTIONS
// ========================================

async function loadInspections() {
    if (!recordsContainer) return;

    recordsContainer.textContent = "Loading inspections...";

    try {
        const response = await authenticatedFetch(
            `${API_URL}/api/inspections`
        );

        const data = await readResponse(response);

        const inspections = Array.isArray(data)
            ? data
            : (data.records || data.inspections || []);

        displayInspections(inspections);

    } catch (error) {
        recordsContainer.textContent =
            "Could not load inspections.";

        console.error("Loading inspections error:", error);
    }
}


// ========================================
// 6. DISPLAY INSPECTIONS
// ========================================

function displayInspections(inspections) {
    if (!recordsContainer) return;

    recordsContainer.replaceChildren();

    if (!inspections.length) {
        recordsContainer.textContent =
            "No inspections recorded yet.";
        return;
    }

    inspections.forEach(item => {
        const record = createElement("div", "record");

        const title = createElement(
            "h3",
            "",
            item.location || "Unknown location"
        );

        const details = createElement(
            "p",
            "",
            `Inspector: ${item.inspector_name || "N/A"} | ` +
            `Road: ${item.road_condition || "N/A"} | ` +
            `Lighting: ${item.lighting_condition || "N/A"}`
        );

        const weather = createElement(
            "p",
            "",
            `Weather: ${item.weather_condition || "N/A"} | ` +
            `Issue: ${item.issue_type || "N/A"}`
        );

        const severity = createElement(
            "p",
            "",
            `Risk severity: ${item.severity || "N/A"}`
        );

        const action = createElement(
            "p",
            "",
            `Action taken: ${item.action_taken || "Not specified"}`
        );

        const notes = createElement(
            "p",
            "",
            `Notes: ${item.notes || item.inspection_notes || "No notes"}`
        );

        record.append(
            title,
            details,
            weather,
            severity,
            action,
            notes
        );

        recordsContainer.appendChild(record);
    });
}


// ========================================
// 7. DISPLAY ASSIGNED DEPARTMENTS
// ========================================

function displayAssignedDepartments(departments) {
    if (!statusMessage) return;

    if (!Array.isArray(departments) || !departments.length) {
        return;
    }

    const heading = createElement(
        "h4",
        "",
        "Assigned Departments"
    );

    statusMessage.appendChild(heading);

    departments.forEach(department => {
        const name = department.name ||
            department.department_name ||
            department.key ||
            department.department ||
            "Department";

        const item = createElement(
            "p",
            "",
            `${name} - Pending`
        );

        statusMessage.appendChild(item);
    });
}


// ========================================
// 8. SAVE INSPECTION
// ========================================

if (inspectionForm) {
    inspectionForm.addEventListener("submit", async function(event) {
        event.preventDefault();

        if (!inspectionForm.reportValidity()) {
            return;
        }

        const formData = new FormData(inspectionForm);

        const inspectionData = Object.fromEntries(
            formData.entries()
        );

        const saveButton = document.getElementById("saveInspection");

        const originalButtonText = saveButton
            ? saveButton.textContent
            : "Save inspection";

        try {
            showStatus("Saving inspection...");

            if (saveButton) {
                saveButton.disabled = true;
                saveButton.textContent = "Saving...";
            }

            const response = await authenticatedFetch(
                `${API_URL}/api/inspections`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify(inspectionData)
                }
            );

            const result = await readResponse(response);

            if (statusMessage) {
                statusMessage.replaceChildren();
            }

            showStatus(
                result.message || "Inspection saved successfully!"
            );

            displayAssignedDepartments(
                result.departments ||
                result.assigned_departments
            );

            inspectionForm.reset();

            await loadInspections();
            await loadInspectorTasks();

        } catch (error) {
            showStatus(error.message, false);

            console.error("Saving inspection error:", error);

        } finally {
            if (saveButton) {
                saveButton.disabled = false;
                saveButton.textContent = originalButtonText;
            }
        }
    });
} else {
    console.error(
        "Inspection form not found. Check inspectionForm ID in HTML."
    );
}


// ========================================
// 9. LOAD INSPECTOR TASKS
// ========================================

async function loadInspectorTasks() {
    try {
        const response = await authenticatedFetch(
            `${API_URL}/api/inspector/tasks`
        );

        const data = await readResponse(response);

        allInspectorTasks = Array.isArray(data)
            ? data
            : (
                data.records ||
                data.tasks ||
                []
            );

        const completedTasks = allInspectorTasks.filter(
            task => task.status === "Completed"
        );

        const verifiedTasks = allInspectorTasks.filter(
            task => task.status === "Verified"
        );

        displayVerificationTasks(completedTasks);
        displayVerifiedTasks(verifiedTasks);
        displayRejectionNotifications(allInspectorTasks);

    } catch (error) {
        console.error("Inspector task loading error:", error);

        if (verificationTasks) {
            verificationTasks.textContent =
                "Could not load tasks. Check login or server.";
        }

        const verifiedList = document.getElementById("verifiedTasks");

        if (verifiedList) {
            verifiedList.textContent =
                "Could not load verified tasks.";
        }

        const rejectionList = document.getElementById(
            "rejectionNotifications"
        );

        if (rejectionList) {
            rejectionList.textContent =
                "Could not load rejection notifications.";
        }
    }
}


// ========================================
// 10. DISPLAY COMPLETED TASKS FOR VERIFICATION
// ========================================

function displayVerificationTasks(tasks) {
    if (!verificationTasks) return;

    verificationTasks.replaceChildren();

    if (!tasks.length) {
        verificationTasks.textContent =
            "No tasks are waiting for verification.";
        return;
    }

    tasks.forEach(task => {
        const taskId = getTaskId(task);

        const card = createElement(
            "div",
            "record verification-record"
        );

        const title = createElement(
            "h3",
            "",
            task.location || "Unknown location"
        );

        const details = createElement(
            "p",
            "",
            `Task ID: ${taskId ?? "N/A"} | Department: ${getTaskDepartment(task)}`
        );

        const issue = createElement(
            "p",
            "",
            `Issue: ${task.issue_type || "N/A"}`
        );

        const progress = createElement(
            "p",
            "",
            `Progress: ${Number(task.progress || 0)}%`
        );

        const status = createElement(
            "p",
            "task-status-completed",
            "COMPLETED - AWAITING INSPECTOR VERIFICATION"
        );

        card.append(
            title,
            details,
            issue,
            progress,
            status
        );

        if (task.completion_photo) {
            const photo = document.createElement("img");

            photo.src = getTaskPhotoURL(task.completion_photo);
            photo.alt = "Department completion photo";
            photo.loading = "lazy";

            photo.style.maxWidth = "100%";
            photo.style.marginTop = "10px";

            card.appendChild(photo);
        } else {
            card.appendChild(
                createElement(
                    "p",
                    "",
                    "No completion photo available."
                )
            );
        }

        const notes = document.createElement("textarea");

        notes.className = "verification-notes";
        notes.placeholder =
            "Enter verification notes or reopening reason...";
        notes.rows = 3;

        card.appendChild(notes);

        const buttons = createElement(
            "div",
            "verification-buttons"
        );

        const verifyButton = createElement(
            "button",
            "",
            "Verify Task"
        );

        verifyButton.type = "button";

        const reopenButton = createElement(
            "button",
            "",
            "Reopen Task"
        );

        reopenButton.type = "button";

        verifyButton.addEventListener("click", () => {
            verifyTask(
                taskId,
                notes,
                verifyButton,
                reopenButton
            );
        });

        reopenButton.addEventListener("click", () => {
            reopenTask(
                taskId,
                notes,
                verifyButton,
                reopenButton
            );
        });

        buttons.append(verifyButton, reopenButton);

        card.appendChild(buttons);
        verificationTasks.appendChild(card);
    });
}


// ========================================
// 11. DISPLAY VERIFIED TASKS
// ========================================

function displayVerifiedTasks(tasks) {
    const container = document.getElementById("verifiedTasks");

    if (!container) return;

    container.replaceChildren();

    if (!tasks.length) {
        container.textContent =
            "No tasks have been verified yet.";
        return;
    }

    tasks.forEach(task => {
        const card = createElement(
            "div",
            "record verified-record"
        );

        const title = createElement(
            "h3",
            "",
            task.location || "Unknown location"
        );

        const details = createElement(
            "p",
            "",
            `Task ID: ${getTaskId(task) ?? "N/A"} | Department: ${getTaskDepartment(task)}`
        );

        const issue = createElement(
            "p",
            "",
            `Issue: ${task.issue_type || "N/A"}`
        );

        const progress = createElement(
            "p",
            "",
            `Progress: ${Number(task.progress || 0)}%`
        );

        const status = createElement(
            "p",
            "verified-status",
            "VERIFIED BY INSPECTOR"
        );

        const date = createElement(
            "p",
            "",
            `Last updated: ${formatDate(task.updated_at)}`
        );

        const notes = createElement(
            "p",
            "",
            `Verification notes: ${task.verification_notes || "No notes added"}`
        );

        card.append(
            title,
            details,
            issue,
            progress,
            status,
            date,
            notes
        );

        if (task.completion_photo) {
            const photo = document.createElement("img");

            photo.src = getTaskPhotoURL(task.completion_photo);
            photo.alt = "Verified task completion photo";
            photo.loading = "lazy";
            photo.style.maxWidth = "100%";

            card.appendChild(photo);
        }

        container.appendChild(card);
    });
}


// ========================================
// 12. DEPARTMENT REJECTION NOTIFICATIONS
// ========================================

function displayRejectionNotifications(tasks) {
    const container = document.getElementById(
        "rejectionNotifications"
    );

    const countElement = document.getElementById("rejectionCount");

    if (!container) return;

    const rejectionEvents = [];

    tasks.forEach(task => {
        const history = getTaskHistory(task);

        const rejectedHistory = history.filter(
            item => String(item.new_status || "").toLowerCase() === "rejected"
        );

        rejectedHistory.forEach(event => {
            rejectionEvents.push({
                task,
                reason: event.notes ||
                    task.rejection_reason ||
                    "No reason provided",

                changedBy: event.changed_by ||
                    getTaskDepartment(task),

                date: event.created_at
            });
        });

        // Fallback when task history is not included in API response
        if (
            rejectedHistory.length === 0 &&
            String(task.status || "").toLowerCase() === "rejected"
        ) {
            rejectionEvents.push({
                task,
                reason: task.rejection_reason || "No reason provided",
                changedBy: getTaskDepartment(task),
                date: task.updated_at
            });
        }
    });

    rejectionEvents.sort((a, b) => {
        return new Date(b.date || 0) - new Date(a.date || 0);
    });

    if (countElement) {
        countElement.textContent = String(rejectionEvents.length);
    }

    if (
        previousRejectionCount !== null &&
        rejectionEvents.length > previousRejectionCount
    ) {
        showStatus(
            "New department rejection received. Check notifications.",
            false
        );
    }

    previousRejectionCount = rejectionEvents.length;

    container.replaceChildren();

    if (!rejectionEvents.length) {
        container.textContent =
            "No department rejections have been recorded.";
        return;
    }

    rejectionEvents.forEach(event => {
        const task = event.task;

        const card = createElement(
            "div",
            "record rejection-record"
        );

        const heading = createElement(
            "h3",
            "",
            `Task #${getTaskId(task) ?? "N/A"} - ${task.location || "Unknown location"}`
        );

        const department = createElement(
            "p",
            "",
            `Department: ${getTaskDepartment(task)}`
        );

        const issue = createElement(
            "p",
            "",
            `Issue: ${task.issue_type || "N/A"}`
        );

        const reason = createElement(
            "p",
            "rejection-reason",
            `Rejection reason: ${event.reason}`
        );

        const rejectedBy = createElement(
            "p",
            "",
            `Rejected by: ${event.changedBy}`
        );

        const date = createElement(
            "p",
            "",
            `Date: ${formatDate(event.date)}`
        );

        const status = createElement(
            "p",
            "rejected-status",
            "DEPARTMENT REJECTED"
        );

        card.append(
            heading,
            department,
            issue,
            reason,
            rejectedBy,
            date,
            status
        );

        container.appendChild(card);
    });
}


// ========================================
// 13. VERIFY TASK
// ========================================

async function verifyTask(
    taskId,
    notesElement,
    verifyButton,
    reopenButton
) {
    if (taskId === undefined || taskId === null) {
        alert("Task ID is missing. Cannot verify this task.");
        return;
    }

    const confirmed = confirm(
        "Are you sure you want to verify this completed task?"
    );

    if (!confirmed) return;

    verifyButton.disabled = true;
    reopenButton.disabled = true;

    try {
        const response = await authenticatedFetch(
            `${API_URL}/api/tasks/${encodeURIComponent(taskId)}/verify`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    verified: true,
                    notes: notesElement.value.trim()
                })
            }
        );

        const result = await readResponse(response);

        alert(result.message || "Task verified successfully!");

        await loadInspectorTasks();

    } catch (error) {
        alert(error.message);

        verifyButton.disabled = false;
        reopenButton.disabled = false;

        console.error("Verification error:", error);
    }
}


// ========================================
// 14. REOPEN TASK
// ========================================

async function reopenTask(
    taskId,
    notesElement,
    verifyButton,
    reopenButton
) {
    if (taskId === undefined || taskId === null) {
        alert("Task ID is missing. Cannot reopen this task.");
        return;
    }

    const reason = notesElement.value.trim();

    if (!reason) {
        alert("Please enter a reason before reopening the task.");
        return;
    }

    const confirmed = confirm(
        "Are you sure you want to reopen this task?"
    );

    if (!confirmed) return;

    verifyButton.disabled = true;
    reopenButton.disabled = true;

    try {
        const response = await authenticatedFetch(
            `${API_URL}/api/tasks/${encodeURIComponent(taskId)}/verify`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    verified: false,
                    notes: reason
                })
            }
        );

        const result = await readResponse(response);

        alert(result.message || "Task reopened successfully!");

        await loadInspectorTasks();

    } catch (error) {
        alert(error.message);

        verifyButton.disabled = false;
        reopenButton.disabled = false;

        console.error("Reopen error:", error);
    }
}


// ========================================
// 15. REFRESH BUTTONS
// ========================================

if (refreshButton) {
    refreshButton.addEventListener(
        "click",
        loadInspections
    );
}

if (refreshTasksButton) {
    refreshTasksButton.addEventListener(
        "click",
        loadInspectorTasks
    );
}


// ========================================
// 16. INITIALIZE DASHBOARD
// ========================================

async function initializeInspectorDashboard() {
    try {
        await verifyInspectorSession();

        createLogoutButton();
        createInspectorPanels();

        await Promise.all([
            loadInspections(),
            loadInspectorTasks()
        ]);

    } catch (error) {
        console.error(
            "Inspector dashboard initialization error:",
            error
        );
    }
}

initializeInspectorDashboard();


// ========================================
// 17. AUTOMATIC NOTIFICATION REFRESH
// ========================================

setInterval(() => {
    if (
        localStorage.getItem("roadguard_token") &&
        localStorage.getItem("roadguard_role") === "inspector"
    ) {
        loadInspectorTasks();
    }
}, 15000);
