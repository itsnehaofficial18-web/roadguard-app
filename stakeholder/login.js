
const API_URL = "http://127.0.0.1:8000";

const loginForm = document.getElementById("loginForm");
const message = document.getElementById("message");
const loginButton = document.getElementById("loginButton");

const params = new URLSearchParams(window.location.search);
const requestedRole = params.get("role");

// Validate requested portal
if (
    requestedRole &&
    !["inspector", "ghmc_admin"].includes(requestedRole)
) {
    message.textContent = "Invalid portal selected.";
    message.className = "error";
    loginButton.disabled = true;
}

// Show the selected portal
const heading = document.querySelector("h1");

if (heading && requestedRole === "inspector") {
    heading.textContent = "INSPECTOR LOGIN";
} else if (heading && requestedRole === "ghmc_admin") {
    heading.textContent = "GHMC ADMIN LOGIN";
}

loginForm.addEventListener("submit", async function(event) {
    event.preventDefault();

    const user_id = document.getElementById("user_id").value.trim();
    const password = document.getElementById("password").value;

    message.textContent = "";
    message.className = "";

    loginButton.disabled = true;
    loginButton.textContent = "PLEASE WAIT...";

    try {
        const response = await fetch(`${API_URL}/api/login`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                user_id,
                password
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.detail || "Invalid ID or password.");
        }

        if (!data.access_token || !data.role || !data.user_id) {
            throw new Error("Invalid login response.");
        }

        if (!["inspector", "ghmc_admin"].includes(data.role)) {
            throw new Error("Invalid user role.");
        }

        if (requestedRole && data.role !== requestedRole) {
            throw new Error(
                requestedRole === "inspector"
                    ? "Inspector account required. GHMC account cannot access this portal."
                    : "GHMC Admin account required. Inspector account cannot access this portal."
            );
        }

        // Clear any previous login session
        localStorage.removeItem("roadguard_token");
        localStorage.removeItem("roadguard_role");
        localStorage.removeItem("roadguard_user_id");

        // Save the newly authenticated account
        localStorage.setItem("roadguard_token", data.access_token);
        localStorage.setItem("roadguard_role", data.role);
        localStorage.setItem("roadguard_user_id", data.user_id);

        message.textContent = "Login successful!";
        message.className = "success";

        if (data.role === "inspector") {
            window.location.replace("/stakeholder/inspector.html");
        } else {
            window.location.replace("/stakeholder/ghmc.html");
        }

    } catch (error) {
        message.textContent = error.message;
        message.className = "error";

        loginButton.disabled = false;
        loginButton.textContent = "LOGIN";
    }
});
