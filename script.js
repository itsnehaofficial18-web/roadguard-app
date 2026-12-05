// ========================================
// ROADGUARD - PREDICTION AND ANALYTICS
// MYSQL VERSION
// ========================================


// Backend API
const API_URL = "";


// ========================================
// 1. HTML ELEMENTS
// ========================================

const predictionForm = document.getElementById("predictionForm");
const predictButton = document.getElementById("predictButton");
const formMessage = document.getElementById("formMessage");

const resultEmpty = document.getElementById("resultEmpty");
const resultBox = document.getElementById("resultBox");
const predictionText = document.getElementById("predictionText");
const probabilitiesContainer = document.getElementById("probabilities");

const currentChartSection = document.querySelector(".current-chart");
const refreshAnalyticsButton = document.getElementById("refreshAnalytics");
const analyticsMessage = document.getElementById("analyticsMessage");


// ========================================
// 2. CHART VARIABLES
// ========================================

let currentPredictionChart = null;
let severityChart = null;
let weatherChart = null;
let lightingChart = null;
let surfaceChart = null;


// ========================================
// 3. CHART DEFAULT SETTINGS
// ========================================

if (typeof Chart !== "undefined") {

    Chart.defaults.color = "#91a3ad";
    Chart.defaults.font.family = "Manrope, Arial, sans-serif";
    Chart.defaults.plugins.legend.labels.usePointStyle = true;

}


// ========================================
// 4. COMMON API HELPER
// ========================================

async function apiRequest(url, options = {}) {

    const response = await fetch(`${API_URL}${url}`, options);

    let data;

    try {

        data = await response.json();

    } catch {

        throw new Error("Invalid response from backend.");

    }

    if (!response.ok) {

        throw new Error(
            data.detail || data.message || "Something went wrong."
        );

    }

    return data;

}


// ========================================
// 5. PREDICTION FORM SUBMISSION
// ========================================

if (predictionForm && predictButton && formMessage) {

    predictionForm.addEventListener("submit", async function (event) {

        event.preventDefault();

        formMessage.textContent = "";

        predictButton.disabled = true;
        predictButton.textContent = "Analyzing...";


        const formData = new FormData(predictionForm);

        const inputData = Object.fromEntries(formData.entries());


        // Optional fields
        const optionalFields = [
            "Time",
            "Day_of_week",
            "Age_band_of_driver",
            "Sex_of_driver",
            "Driving_experience"
        ];


        // Convert empty optional values to null
        optionalFields.forEach(function (field) {

            if (
                inputData[field] === undefined ||
                inputData[field].trim() === ""
            ) {

                inputData[field] = null;

            }

        });


        try {

            // Send accident details to FastAPI
            const data = await apiRequest("/api/predict", {

                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify(inputData)

            });


            // Display actual ML prediction
            showPredictionResult(data);


            // Refresh MySQL analytics
            await loadHistoricalAnalytics();


            if (data.saved_to_mysql === true) {

                formMessage.textContent =
                    "Prediction completed and saved successfully to MySQL.";

            }

            else if (data.saved_to_mysql === false) {

                formMessage.textContent =
                    "Prediction completed, but the MySQL record was not saved.";

            }

            else {

                formMessage.textContent =
                    "Prediction completed successfully.";

            }

        }

        catch (error) {

            console.error("Prediction error:", error);

            formMessage.textContent = error.message;

        }

        finally {

            predictButton.disabled = false;

            predictButton.innerHTML =
                "<span>Analyze Accident</span><span>→</span>";

        }

    });

}

else {

    console.error("Prediction form elements are missing.");

}


// ========================================
// 6. DISPLAY PREDICTION RESULT
// ========================================


function showPredictionResult(data) {

    if (!data || !data.prediction) {
        throw new Error(
            "Prediction result was not received from the backend."
        );
    }

    // Hide waiting message
    if (resultEmpty) {
        resultEmpty.hidden = true;
        resultEmpty.style.display = "none";
    }

    // Show prediction result
    if (resultBox) {
        resultBox.hidden = false;
        resultBox.style.display = "block";
    }

    const prediction = String(data.prediction);

    if (predictionText) {
        predictionText.textContent = prediction;

        const severity = prediction.toLowerCase();

        if (severity.includes("fatal")) {
            predictionText.style.color = "#ff6b75";
        } else if (severity.includes("serious")) {
            predictionText.style.color = "#f5bd4f";
        } else {
            predictionText.style.color = "#35d49a";
        }
    }

    const probabilities = data.probabilities || {};

    showProbabilities(probabilities);
    showCurrentPredictionChart(probabilities);
}

    
    

// ========================================
// 7. DISPLAY PROBABILITY BARS
// ========================================

function showProbabilities(probabilities) {

    if (!probabilitiesContainer) {
        return;
    }

    probabilitiesContainer.innerHTML = "";


    const entries = Object.entries(probabilities);


    if (entries.length === 0) {

        probabilitiesContainer.textContent =
            "Probability details are unavailable.";

        return;

    }


    entries.forEach(function ([label, value]) {

        const numericValue = Number(value);

        // Support both decimal probabilities and percentages
        const percentage =
            numericValue <= 1
                ? numericValue * 100
                : numericValue;


        const safePercentage = Math.max(
            0,
            Math.min(100, percentage)
        );


        const item = document.createElement("div");
        item.className = "probability-item";


        const labelRow = document.createElement("div");
        labelRow.className = "probability-label";


        const name = document.createElement("span");
        name.textContent = label;


        const percentageText = document.createElement("span");
        percentageText.textContent =
            `${safePercentage.toFixed(2)}%`;


        labelRow.appendChild(name);
        labelRow.appendChild(percentageText);


        const track = document.createElement("div");
        track.className = "probability-track";


        const fill = document.createElement("div");
        fill.className = "probability-fill";

        fill.style.width = `${safePercentage}%`;


        track.appendChild(fill);

        item.appendChild(labelRow);
        item.appendChild(track);

        probabilitiesContainer.appendChild(item);

    });

}


// ========================================
// 8. CURRENT PREDICTION DOUGHNUT CHART
// ========================================
function showCurrentPredictionChart(probabilities) {

    const canvas = document.getElementById("currentPredictionChart");

    if (!canvas || typeof Chart === "undefined") {
        console.error("Chart.js or prediction canvas not found.");
        return;
    }

    const labels = Object.keys(probabilities);

    const values = Object.values(probabilities).map(value => {
        const number = Number(value);
        return number <= 1 ? number * 100 : number;
    });

    if (labels.length === 0) {
        currentChartSection.hidden = true;
        return;
    }

    currentChartSection.hidden = false;

    // Destroy the previous chart attached to this canvas
    const existingChart = Chart.getChart(canvas);

    if (existingChart) {
        existingChart.destroy();
    }

    // Create a fresh chart using the latest prediction
    currentPredictionChart = new Chart(canvas, {

        type: "doughnut",

        data: {
            labels: labels,

            datasets: [{
                data: values,

                backgroundColor: [
                    "#35d49a",
                    "#f5bd4f",
                    "#ff6b75",
                    "#58a6ff"
                ],

                borderWidth: 2,
                borderColor: "#101a23"
            }]
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,

            animation: {
                duration: 800
            },

            plugins: {
                legend: {
                    position: "bottom"
                }
            }
        }
    });

}


// ========================================
// 9. LOAD HISTORICAL ANALYTICS FROM MYSQL
// ========================================

async function loadHistoricalAnalytics() {

    if (!analyticsMessage) {
        return;
    }


    analyticsMessage.textContent =
        "Loading prediction records from MySQL...";


    try {

        const data = await apiRequest(
            "/api/predictions?limit=200"
        );


        const records = data.records || [];


        // Update summary cards
        updateSummaryCards(records);


        // Update charts
        drawSeverityChart(records);
        drawWeatherChart(records);
        drawLightingChart(records);
        drawSurfaceChart(records);


        if (records.length === 0) {

            analyticsMessage.textContent =
                "No prediction records found. Make a prediction to start collecting analytics.";

        }

        else {

            analyticsMessage.textContent =
                `Showing ${records.length} recent prediction records from MySQL.`;

        }

    }

    catch (error) {

        console.error("MySQL analytics error:", error);

        analyticsMessage.textContent =
            error.message || "Unable to load MySQL analytics.";

    }

}


// ========================================
// 10. UPDATE SUMMARY CARDS
// ========================================

function updateSummaryCards(records) {

    let slight = 0;
    let serious = 0;


    records.forEach(function (record) {

        const prediction = String(
            record.prediction || ""
        ).toLowerCase();


        if (prediction.includes("slight")) {

            slight++;

        }

        else if (prediction.includes("serious")) {

            serious++;

        }

    });


    const totalElement = document.getElementById("totalPredictions");
    const slightElement = document.getElementById("slightCount");
    const seriousElement = document.getElementById("seriousCount");


    if (totalElement) {

        totalElement.textContent = records.length;

    }

    if (slightElement) {

        slightElement.textContent = slight;

    }

    if (seriousElement) {

        seriousElement.textContent = serious;

    }

}


// ========================================
// 11. COUNT VALUES FROM DATABASE
// ========================================

function countByField(records, fieldName) {

    const counts = {};


    records.forEach(function (record) {

        const value = record.inputs
            ? record.inputs[fieldName]
            : null;


        const label = value || "Unknown";

        counts[label] = (counts[label] || 0) + 1;

    });


    return counts;

}


// ========================================
// 12. COMMON CHART OPTIONS
// ========================================

function getCommonChartOptions() {

    return {

        responsive: true,
        maintainAspectRatio: false,

        plugins: {

            legend: {

                position: "bottom",

                labels: {

                    padding: 15,
                    usePointStyle: true

                }

            }

        }

    };

}


// ========================================
// 13. CREATE DOUGHNUT CHART
// ========================================

function createDoughnutChart(
    canvasId,
    oldChart,
    labels,
    values
) {

    const canvas = document.getElementById(canvasId);


    if (!canvas || typeof Chart === "undefined") {

        return null;

    }


    if (oldChart) {

        oldChart.destroy();

    }


    return new Chart(canvas, {

        type: "doughnut",

        data: {

            labels: labels,

            datasets: [{

                data: values,

                backgroundColor: [
                    "#35d49a",
                    "#f5bd4f",
                    "#ff6b75",
                    "#58a6ff",
                    "#9068d8",
                    "#42a5c5",
                    "#a3b0c2"
                ],

                borderWidth: 2,
                borderColor: "#101a23"

            }]

        },

        options: getCommonChartOptions()

    });

}


// ========================================
// 14. CREATE BAR CHART
// ========================================

function createBarChart(
    canvasId,
    oldChart,
    labels,
    values
) {

    const canvas = document.getElementById(canvasId);


    if (!canvas || typeof Chart === "undefined") {

        return null;

    }


    if (oldChart) {

        oldChart.destroy();

    }


    return new Chart(canvas, {

        type: "bar",

        data: {

            labels: labels,

            datasets: [{

                label: "Number of Predictions",

                data: values,

                backgroundColor: "#32d6bd",

                borderRadius: 6,

                maxBarThickness: 45

            }]

        },

        options: {

            responsive: true,
            maintainAspectRatio: false,

            plugins: {

                legend: {
                    display: false
                }

            },

            scales: {

                x: {

                    grid: {
                        display: false
                    }

                },

                y: {

                    beginAtZero: true,

                    ticks: {
                        precision: 0
                    }

                }

            }

        }

    });

}


// ========================================
// 15. SEVERITY DISTRIBUTION
// ========================================

function drawSeverityChart(records) {

    const counts = {};


    records.forEach(function (record) {

        const severity = record.prediction || "Unknown";

        counts[severity] = (counts[severity] || 0) + 1;

    });


    severityChart = createDoughnutChart(

        "severityChart",
        severityChart,
        Object.keys(counts),
        Object.values(counts)

    );

}


// ========================================
// 16. WEATHER CONDITIONS
// ========================================

function drawWeatherChart(records) {

    const counts = countByField(
        records,
        "Weather_conditions"
    );


    weatherChart = createBarChart(

        "weatherChart",
        weatherChart,
        Object.keys(counts),
        Object.values(counts)

    );

}


// ========================================
// 17. LIGHTING CONDITIONS
// ========================================

function drawLightingChart(records) {

    const counts = countByField(
        records,
        "Light_conditions"
    );


    lightingChart = createBarChart(

        "lightingChart",
        lightingChart,
        Object.keys(counts),
        Object.values(counts)

    );

}


// ========================================
// 18. ROAD SURFACE CONDITIONS
// ========================================

function drawSurfaceChart(records) {

    const counts = countByField(
        records,
        "Road_surface_conditions"
    );


    surfaceChart = createBarChart(

        "surfaceChart",
        surfaceChart,
        Object.keys(counts),
        Object.values(counts)

    );

}


// ========================================
// 19. REFRESH ANALYTICS
// ========================================

if (refreshAnalyticsButton) {

    refreshAnalyticsButton.addEventListener(
        "click",
        async function () {

            refreshAnalyticsButton.disabled = true;

            refreshAnalyticsButton.textContent =
                "Refreshing...";


            await loadHistoricalAnalytics();


            refreshAnalyticsButton.disabled = false;

            refreshAnalyticsButton.textContent =
                "↻ Refresh Analytics";

        }
    );

}


// ========================================
// 20. INITIAL PAGE LOAD
// ========================================

loadHistoricalAnalytics();