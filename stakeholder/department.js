
"use strict";

// ==========================================
// ROADGUARD DEPARTMENT DASHBOARD
// ==========================================

const API_URL = "";
const department = document.body.dataset.department;

const DEPARTMENT_NAMES = {
    road: "Road Maintenance & Repair",
    electricity: "Electrical Department",
    drainage: "Drainage Department"
};

const PAGE_SIZE = 5;

const elements = {
    total: document.getElementById("totalTasks"),
    pending: document.getElementById("pendingTasks"),
    progress: document.getElementById("progressTasks"),
    completed: document.getElementById("completedTasks"),
    taskList: document.getElementById("taskList"),
    notifications: document.getElementById("notificationList"),
    search: document.getElementById("taskSearch"),
    status: document.getElementById("statusFilter"),
    sort: document.getElementById("taskSort"),
    refresh: document.getElementById("refreshButton"),
    resultCount: document.getElementById("taskResultCount"),
    pagination: document.getElementById("taskPagination")
};

let allTasks = [];
let currentPage = 1;

// ==========================================
// SAFE DOM HELPERS
// ==========================================

function createElement(tag, className, text) {
    const element = document.createElement(tag);

    if (className) {
        element.className = className;
    }

    if (text !== undefined && text !== null) {
        element.textContent = String(text);
    }

    return element;
}

function setText(element, value) {
    if (element) {
        element.textContent = value ?? "Not available";
    }
}

function formatDate(value) {
    if (!value) return "Not available";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Not available";
    }

    return date.toLocaleString();
}

function getProgress(task) {
    return Math.max(0, Math.min(100, Number(task.progress) || 0));
}

// FIX: Supports different task ID field names
function getTaskId(task) {
    return task.id ?? task.task_id ?? task.taskId ?? "";
}

function getStatusClass(status) {
    return "status-" + String(status || "")
        .toLowerCase()
        .replace(/\s+/g, "-");
}

function getPhotoUrl(path) {
    if (
        typeof path === "string" &&
        path.startsWith("/uploads/completions/") &&
        !path.includes("..") &&
        !path.includes("\\")
    ) {
        return path;
    }

    return "";
}

// ==========================================
// API REQUEST
// ==========================================

async function apiRequest(url, options = {}) {
    const response = await fetch(API_URL + url, options);

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(
            data.detail || data.message || `Request failed (${response.status})`
        );
    }

    return data;
}

// ==========================================
// LOAD DASHBOARD
// ==========================================

async function loadDashboard() {
    if (elements.refresh) {
        elements.refresh.disabled = true;
        elements.refresh.textContent = "Loading...";
    }

    try {
        const data = await apiRequest(
            "/api/tasks?department=" + encodeURIComponent(department)
        );

        allTasks = Array.isArray(data.records) ? data.records : [];

        currentPage = 1;

        updateStatistics();
        displayTasks();
        displayNotifications();

    } catch (error) {
        console.error("Dashboard loading error:", error);

        elements.taskList.textContent =
            "Unable to load tasks: " + error.message;

        elements.notifications.textContent =
            "Unable to load notifications.";

    } finally {
        if (elements.refresh) {
            elements.refresh.disabled = false;
            elements.refresh.textContent = "↻ Refresh";
        }
    }
}

// ==========================================
// STATISTICS
// ==========================================

function updateStatistics() {
    setText(elements.total, allTasks.length);

    setText(
        elements.pending,
        allTasks.filter(task => task.status === "Pending").length
    );

    setText(
        elements.progress,
        allTasks.filter(task => task.status === "In Progress").length
    );

    setText(
        elements.completed,
        allTasks.filter(task =>
            ["Completed", "Verified"].includes(task.status)
        ).length
    );
}

// ==========================================
// FILTER AND SORT
// ==========================================

function getFilteredTasks() {
    const search = elements.search.value.trim().toLowerCase();
    const status = elements.status.value;
    const sort = elements.sort.value;

    const tasks = allTasks.filter(task => {
        const matchesStatus = !status || task.status === status;

        const text = [
            getTaskId(task),
            task.location,
            task.issue_type
        ].join(" ").toLowerCase();

        return matchesStatus && (!search || text.includes(search));
    });

    tasks.sort((a, b) => {
        const first = new Date(a.created_at || 0).getTime();
        const second = new Date(b.created_at || 0).getTime();

        return sort === "oldest" ? first - second : second - first;
    });

    return tasks;
}

// ==========================================
// DETAILS
// ==========================================

function addDetail(container, label, value) {
    const item = createElement("div", "detail-item");
    const title = createElement("span", "", label);
    const content = createElement("strong", "", value || "Not available");

    item.append(title, content);
    container.append(item);
}

function createDetails(task) {
    const details = createElement("details", "task-extra-details");
    const summary = createElement("summary", "", "View Full Details");
    const grid = createElement("div", "task-details");

    addDetail(
        grid,
        "Department",
        task.department_name || DEPARTMENT_NAMES[department]
    );

    addDetail(grid, "Task ID", getTaskId(task));
    addDetail(grid, "Severity", task.severity);
    addDetail(grid, "Road Condition", task.road_condition);
    addDetail(grid, "Lighting Condition", task.lighting_condition);
    addDetail(grid, "Weather", task.weather_condition);
    addDetail(grid, "Created At", formatDate(task.created_at));
    addDetail(grid, "Last Updated", formatDate(task.updated_at));
    addDetail(grid, "Rejection Reason", task.rejection_reason);
    addDetail(grid, "Department Notes", task.department_notes);
    addDetail(grid, "Inspector Notes", task.verification_notes);

    const photoUrl = getPhotoUrl(task.completion_photo);

    if (photoUrl) {
        const item = createElement("div", "detail-item");
        const label = createElement("span", "", "Completion Photo");
        const link = createElement("a", "", "View Completion Photo");

        link.href = photoUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";

        item.append(label, link);
        grid.append(item);
    }

    details.append(summary, grid);

    return details;
}

// ==========================================
// STATUS WORKFLOW
// ==========================================

function getAllowedStatuses(status) {
    const transitions = {
        Pending: ["Accepted", "Rejected"],
        Reopened: ["Accepted", "Rejected"],
        Rejected: ["Accepted", "Rejected"],
        Accepted: ["Accepted", "In Progress", "Completed"],
        "In Progress": ["In Progress", "Completed"]
    };

    return transitions[status] || [];
}
// ==========================================
// CREATE FORM GROUP
// ==========================================

function createFormGroup(labelText, control, fullWidth = false) {
    const group = createElement(
        "div",
        fullWidth ? "form-group full-width" : "form-group"
    );

    const label = createElement("label", "", labelText);

    group.append(label, control);

    return group;
}

// ==========================================
// CREATE UPDATE FORM
// ==========================================
function createUpdateForm(task) {
    const allowedStatuses = getAllowedStatuses(task.status);

    if (!allowedStatuses.length) return null;

    const taskId = getTaskId(task);

    if (taskId === "" || taskId === null || taskId === undefined) {
        console.error("Task ID missing:", task);
        return null;
    }

    const form = createElement("form", "task-update-form");
    form.dataset.taskId = String(taskId);

    const needsDecision = ["Pending", "Reopened", "Rejected"].includes(task.status);

    // Status
    const statusSelect = document.createElement("select");
    statusSelect.name = "status";
    statusSelect.required = true;

    allowedStatuses.forEach(status => {
        const option = document.createElement("option");
        option.value = status;
        option.textContent = status;
        statusSelect.append(option);
    });

    // Progress
    const progressInput = document.createElement("input");
    progressInput.type = "number";
    progressInput.name = "progress";
    progressInput.min = "0";
    progressInput.max = "100";
    progressInput.value = String(getProgress(task));

    // Rejection reason
    const rejectionInput = document.createElement("textarea");
    rejectionInput.name = "rejection_reason";
    rejectionInput.placeholder = "Enter reason for rejection";
    rejectionInput.value = task.rejection_reason || "";

    const rejectionGroup = createFormGroup(
        "Rejection Reason",
        rejectionInput,
        true
    );

    // Completion photo
    const photoInput = document.createElement("input");
    photoInput.type = "file";
    photoInput.name = "completion_photo";
    photoInput.accept = ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";

    const photoPreview = createElement("div", "photo-preview");
    const photoGroup = createElement("div", "form-group full-width");

    const photoLabel = createElement(
        "label",
        "",
        "Completion Photo (Required at 100%)"
    );

    const photoHelp = createElement(
        "small",
        "",
        "JPG, PNG or WEBP · Maximum 5 MB"
    );

    photoGroup.append(photoLabel, photoInput, photoHelp, photoPreview);

    // Notes
    const notesInput = document.createElement("textarea");
    notesInput.name = "notes";
    notesInput.placeholder = "Enter maintenance or work details";

    // Button
    const button = createElement("button", "update-button", "Save Update");
    button.type = "submit";

    const statusGroup = createFormGroup("Task Decision", statusSelect);

    const progressGroup = createFormGroup(
        "Work Progress (%)",
        progressInput
    );

    const notesGroup = createFormGroup("Work Notes", notesInput, true);

    if (needsDecision) {
        progressGroup.hidden = true;
        photoGroup.hidden = true;
        rejectionGroup.hidden = statusSelect.value !== "Rejected";
        rejectionInput.required = statusSelect.value === "Rejected";

    } else {
        statusGroup.hidden = true;
        rejectionGroup.hidden = true;
        photoGroup.hidden = true;
    }

    form.append(
        statusGroup,
        progressGroup,
        rejectionGroup,
        photoGroup,
        notesGroup,
        button
    );

    // Automatically update status based on progress
    function updateProgressStatus() {
        const value = Number(progressInput.value);

        if (value === 100) {
            statusSelect.value = "Completed";
            photoGroup.hidden = false;
            photoInput.required = true;

        } else if (value > 0) {
            statusSelect.value = "In Progress";
            photoGroup.hidden = true;
            photoInput.required = false;

        } else {
            statusSelect.value =
                task.status === "In Progress"
                    ? "In Progress"
                    : "Accepted";

            photoGroup.hidden = true;
            photoInput.required = false;
        }
    }

    if (!needsDecision) {
        updateProgressStatus();

        progressInput.addEventListener("input", updateProgressStatus);
    }

    // Show rejection reason only when Reject is selected
    statusSelect.addEventListener("change", () => {
        if (needsDecision) {
            rejectionGroup.hidden = statusSelect.value !== "Rejected";
            rejectionInput.required = statusSelect.value === "Rejected";
        }
    });

    // Photo preview and validation
    photoInput.addEventListener("change", () => {
        photoPreview.replaceChildren();

        const file = photoInput.files[0];
        if (!file) return;

        const validTypes = ["image/jpeg", "image/png", "image/webp"];

        if (!validTypes.includes(file.type)) {
            alert("Select a JPG, PNG or WEBP image.");
            photoInput.value = "";
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            alert("Image size must not exceed 5 MB.");
            photoInput.value = "";
            return;
        }

        const image = document.createElement("img");
        image.src = URL.createObjectURL(file);
        image.alt = "Completion photo preview";

        const name = createElement("span", "", file.name);
        const preview = createElement("div", "selected-photo-preview");

        preview.append(image, name);
        photoPreview.append(preview);
    });

    return form;
}

// ==========================================
// TASK CARD
// ==========================================

function createTaskCard(task) {
    const card = createElement("article", "task-card");

    const header = createElement("div", "task-card-header");
    const mainInfo = createElement("div", "task-main-info");

    const location = createElement(
        "h3",
        "",
        task.location || "Location unavailable"
    );

    const idText = createElement(
        "p",
        "task-id",
        "Task #" + getTaskId(task) +
        " · " + (task.issue_type || "Maintenance issue")
    );

    mainInfo.append(location, idText);

    const badge = createElement(
        "span",
        "status-badge " + getStatusClass(task.status),
        task.status || "Pending"
    );

    header.append(mainInfo, badge);

    const progressSection = createElement("div", "task-progress-section");
    const progressHeading = createElement("div", "progress-heading");

    const progressLabel = createElement("span", "", "Work Progress");
    const progressValue = getProgress(task);

    const progressNumber = createElement(
        "strong",
        "",
        progressValue + "%"
    );

    progressHeading.append(progressLabel, progressNumber);

    const track = createElement("div", "progress-track");
    const fill = createElement("div", "progress-fill");

    fill.style.width = progressValue + "%";

    track.append(fill);
    progressSection.append(progressHeading, track);

    card.append(header, progressSection, createDetails(task));

    if (task.status === "Completed") {
        const message = createElement(
            "div",
            "task-state-message awaiting"
        );

        message.append(
            createElement("strong", "", "✓ Work Completed"),
            createElement(
                "span",
                "",
                "Awaiting Inspector Verification"
            )
        );

        card.append(message);

    } else if (task.status === "Verified") {
        const message = createElement(
            "div",
            "task-state-message verified"
        );

        message.append(
            createElement("strong", "", "✓ Verified by Inspector"),
            createElement(
                "span",
                "",
                "This task is locked. No further updates allowed."
            )
        );

        card.append(message);

    } else {
        const form = createUpdateForm(task);

        if (form) {
            const wrapper = createElement(
                "details",
                "task-update-details"
            );

            const summary = createElement(
                "summary",
                "",
                "Update Task"
            );

            wrapper.append(summary, form);
            card.append(wrapper);
        }
    }

    return card;
}

// ==========================================
// DISPLAY TASKS
// ==========================================

function displayTasks() {
    const tasks = getFilteredTasks();

    const totalPages = Math.max(
        1,
        Math.ceil(tasks.length / PAGE_SIZE)
    );

    currentPage = Math.min(currentPage, totalPages);

    const start = (currentPage - 1) * PAGE_SIZE;

    const pageTasks = tasks.slice(
        start,
        start + PAGE_SIZE
    );

    elements.taskList.replaceChildren();

    elements.resultCount.textContent = tasks.length
        ? `Showing ${start + 1}-${Math.min(
            start + PAGE_SIZE,
            tasks.length
        )} of ${tasks.length} tasks`
        : "No matching tasks";

    if (!pageTasks.length) {
        elements.taskList.append(
            createElement(
                "p",
                "empty-message",
                "No matching department tasks found."
            )
        );
    } else {
        pageTasks.forEach(task => {
            elements.taskList.append(createTaskCard(task));
        });
    }

    displayPagination(totalPages);
}

// ==========================================
// PAGINATION
// ==========================================

function displayPagination(totalPages) {
    elements.pagination.replaceChildren();

    if (totalPages <= 1) return;

    const previous = createElement(
        "button",
        "page-button",
        "← Previous"
    );

    previous.type = "button";
    previous.disabled = currentPage === 1;

    previous.addEventListener("click", () => {
        currentPage--;
        displayTasks();
    });

    const indicator = createElement(
        "span",
        "page-indicator",
        `Page ${currentPage} of ${totalPages}`
    );

    const next = createElement(
        "button",
        "page-button",
        "Next →"
    );

    next.type = "button";
    next.disabled = currentPage === totalPages;

    next.addEventListener("click", () => {
        currentPage++;
        displayTasks();
    });

    elements.pagination.append(
        previous,
        indicator,
        next
    );
}

// ==========================================
// UPDATE TASK
// ==========================================

async function updateTask(form) {
    const taskId = form.dataset.taskId;

    if (!taskId || taskId === "undefined" || taskId === "null") {
        alert("Task ID missing. Please refresh the dashboard.");
        return;
    }

    const status = form.elements.status.value;
    const progress = Number(form.elements.progress.value);

    const rejectionReason =
        form.elements.rejection_reason.value.trim();

    const notes = form.elements.notes.value.trim();

    const photo = form.elements.completion_photo.files[0];

    if (status === "Rejected" && !rejectionReason) {
        alert("Please enter the rejection reason.");
        return;
    }

    if (!Number.isFinite(progress) || progress < 0 || progress > 100) {
        alert("Progress must be between 0 and 100.");
        return;
    }

    if (status === "Completed" && progress !== 100) {
        alert("Progress must be 100% to complete the task.");
        return;
    }

    if (status === "Completed" && !photo) {
        alert("100% complete ayithe completion photo compulsory.");
        return;
    }

    if (photo) {
        const validTypes = ["image/jpeg", "image/png", "image/webp"];

        if (!validTypes.includes(photo.type)) {
            alert("Select a JPG, PNG or WEBP image.");
            return;
        }

        if (photo.size > 5 * 1024 * 1024) {
            alert("Image size must not exceed 5 MB.");
            return;
        }
    }

    const formData = new FormData();

    formData.append("status", status);
    formData.append("progress", String(progress));
    formData.append("rejection_reason", rejectionReason);
    formData.append("notes", notes);

    if (photo) {
        formData.append("completion_photo", photo);
    }

    const button = form.querySelector(".update-button");

    button.disabled = true;
    button.textContent = "Saving...";

    try {
        const updateUrl =
            `/api/tasks/${encodeURIComponent(taskId)}/status`;

        const result = await apiRequest(updateUrl, {
            method: "PATCH",
            body: formData
        });

        alert(result.message || "Task updated successfully.");

        await loadDashboard();

    } catch (error) {
        console.error("Task update error:", error);

        alert("Task update failed: " + error.message);

        button.disabled = false;
        button.textContent = "Save Update";
    }
}

// ==========================================
// FORM SUBMISSION
// ==========================================

elements.taskList.addEventListener("submit", event => {
    if (!event.target.matches(".task-update-form")) {
        return;
    }

    event.preventDefault();

    updateTask(event.target);
});

// ==========================================
// NOTIFICATIONS
// ==========================================

function displayNotifications() {
    elements.notifications.replaceChildren();

    const notifications = [];

    allTasks.forEach(task => {
        const history = Array.isArray(task.status_history)
            ? task.status_history
            : [];

        history.forEach(item => {
            notifications.push({
                taskId: getTaskId(task),
                location: task.location,
                oldStatus: item.old_status || "",
                newStatus: item.new_status || item.status || "",
                notes: item.notes || item.note || "",
                changedBy: item.changed_by || "System",
                date: item.created_at || item.updated_at
            });
        });
    });

    notifications.sort((a, b) =>
        new Date(b.date || 0) -
        new Date(a.date || 0)
    );

    notifications.slice(0, 15).forEach(item => {
        const card = createElement(
            "div",
            "notification-item"
        );

        const icon = createElement(
            "div",
            "notification-icon",
            "↗"
        );

        const content = createElement(
            "div",
            "notification-content"
        );

        content.append(
            createElement(
                "h4",
                "",
                `Task #${item.taskId} · ${item.newStatus || "Updated"}`
            ),

            createElement(
                "p",
                "",
                item.location || "Location unavailable"
            ),

            createElement(
                "p",
                "",
                `${item.oldStatus || "New Task"} → ${item.newStatus || "Updated"}`
            )
        );

        if (item.notes) {
            content.append(
                createElement("p", "", item.notes)
            );
        }

        content.append(
            createElement(
                "small",
                "",
                `${item.changedBy} · ${formatDate(item.date)}`
            )
        );

        card.append(icon, content);

        elements.notifications.append(card);
    });

    if (!notifications.length) {
        elements.notifications.append(
            createElement(
                "p",
                "empty-message",
                "No notifications available yet."
            )
        );
    }
}

// ==========================================
// EVENT LISTENERS
// ==========================================

elements.search.addEventListener("input", () => {
    currentPage = 1;
    displayTasks();
});

elements.status.addEventListener("change", () => {
    currentPage = 1;
    displayTasks();
});

elements.sort.addEventListener("change", () => {
    currentPage = 1;
    displayTasks();
});

elements.refresh.addEventListener(
    "click",
    loadDashboard
);

document.querySelectorAll(".nav-link").forEach(link => {
    link.addEventListener("click", () => {
        document.querySelectorAll(".nav-link").forEach(item => {
            item.classList.remove("active");
        });

        link.classList.add("active");
    });
});

// ==========================================
// INITIALIZATION
// ==========================================

if (!DEPARTMENT_NAMES[department]) {
    elements.taskList.textContent = "Invalid department.";
} else {
    loadDashboard();
}
