const fs = require('fs');
const path = require('path');

// Configuration
const JSON_FILE = 'attendance_multi_week.json';
const OUTPUT_FILE = 'attendance_dashboard.html';

// Unit Logic Constants
const REF_DATE = new Date('2026-01-08'); // Week of Jan 4-10
const REF_UNIT = 5;
const REF_SUB = 2;

function getWeekStart(date) {
    const d = new Date(date);
    const day = d.getDay(); // 0 is Sunday
    const diff = d.getDate() - day; // Adjust to Sunday
    d.setDate(diff);
    d.setHours(0, 0, 0, 0);
    return d;
}

function calculateUnit(lessonDateStr) {
    // Parse "DEC.16.2025" or "JAN.08.2026"
    // Format: MMM.DD.YYYY HH:mm
    const parts = lessonDateStr.trim().split(/[\s.]+/);
    // parts: [MMM, DD, YYYY, HH:mm]
    if (parts.length < 3) return { unit: '?', sub: '?' };

    const monthMap = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
    const month = monthMap[parts[0].toUpperCase()];
    const day = parseInt(parts[1], 10);
    const year = parseInt(parts[2], 10);

    const lessonDate = new Date(year, month, day);

    const refWeekStart = getWeekStart(REF_DATE);
    const targetWeekStart = getWeekStart(lessonDate);

    const msPerWeek = 7 * 24 * 60 * 60 * 1000;
    const diffWeeks = Math.round((refWeekStart - targetWeekStart) / msPerWeek);

    // Formula: flatIndex = (Unit * 5 + Sub) - diffWeeks
    const flatRef = (REF_UNIT * 5) + REF_SUB;
    const flatTarget = flatRef - diffWeeks;

    const unit = Math.floor((flatTarget - 1) / 5);
    // JS % operator can return negative. Handle correctly:
    const sub = (((flatTarget - 1) % 5) + 5) % 5 + 1;

    return `${unit}.${sub}`;
}

function parseHeader(header) {
    // Example: "LESSON DETAILS :    02IPCXP2501    G5/6    DEC.16.2025 11:30    P - SEC"
    // Normalize spaces (including NBSP \u00A0)
    const cleanBox = header.replace(/[\s\u00A0]+/g, ' ').trim();
    // Regex to extract parts. 
    // Look for Code (alphanum), Level (alphanum characters and slashes/dashes), Date (MMM.DD.YYYY H:MM)
    const regex = /LESSON DETAILS\s*:\s*([A-Z0-9]+)\s+([A-Z0-9/-]+)\s+([A-Z]{3}\.\d{2}\.\d{4}\s+\d{1,2}:\d{2})/;
    const match = cleanBox.match(regex);

    if (match) {
        return {
            code: match[1],
            level: match[2],
            datetime: match[3]
        };
    }
    // Fallback if regex still fails, try less strict matching
    const dateMatch = cleanBox.match(/([A-Z]{3}\.\d{2}\.\d{4}\s+\d{1,2}:\d{2})/);
    if (dateMatch) {
        return {
            code: 'UNKNOWN',
            level: '?',
            datetime: dateMatch[1]
        };
    }

    return { code: 'UNKNOWN', level: '?', datetime: header };
}

// 1. Read Data
if (!fs.existsSync(JSON_FILE)) {
    console.error(`Error: ${JSON_FILE} not found.`);
    process.exit(1);
}
const rawData = fs.readFileSync(JSON_FILE, 'utf8');
const lessons = JSON.parse(rawData);

// 2. Enrich Data
const enrichedLessons = lessons.map(lesson => {
    const parsed = parseHeader(lesson.header);
    let unit = 'N/A';
    let timestamp = 0;
    let dayOfWeek = '';
    let formattedTime = '';

    // Calculate Timestamp & Unit
    if (parsed.datetime !== lesson.header) {
        // Parse date for timestamp
        const parts = parsed.datetime.trim().split(/[\s.]+/);
        if (parts.length >= 4) {
            const monthMap = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
            const month = monthMap[parts[0].toUpperCase()] || 0;
            const day = parseInt(parts[1], 10);
            const year = parseInt(parts[2], 10);

            // Time: 16:30
            const timeParts = parts[3].split(':');
            const hour = parseInt(timeParts[0], 10);
            const minute = parseInt(timeParts[1], 10);

            const d = new Date(year, month, day, hour, minute);
            timestamp = d.getTime();

            // Format Day and Time
            const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
            dayOfWeek = days[d.getDay()];

            const ampm = hour >= 12 ? 'PM' : 'AM';
            const h12 = hour % 12 || 12;
            const mStr = minute < 10 ? '0' + minute : minute;
            formattedTime = h12 + ':' + mStr + ' ' + ampm;

            unit = calculateUnit(parsed.datetime);
        }
    }

    // Determine Category (Primary vs Secondary)
    const lvl = parsed.level.toUpperCase();
    const isSecondary = lvl.includes('7') || lvl.includes('8') || lvl.includes('9') || lvl.includes('10') || lvl.includes('11') || lvl.includes('12');
    const category = isSecondary ? 'Secondary' : 'Primary';

    // Intensive Check
    const intensiveCodes = ['02IPBXP2502', '02IPCXP2501', '01IPDXS2502'];
    const isIntensive = intensiveCodes.includes(parsed.code);

    return {
        ...lesson,
        parsedCode: parsed.code,
        parsedLevel: parsed.level,
        parsedDatetime: parsed.datetime,
        timestamp: timestamp,
        dayOfWeek: dayOfWeek,
        formattedTime: formattedTime,
        category: category,
        isIntensive: isIntensive,
        unit: unit,
        // Calculate aggregate stats
        stats: {
            total: lesson.students.length,
            attended: lesson.students.filter(s => s.attendance === 'attended').length,
            pending: lesson.students.filter(s => s.attendance === 'pending').length,
            cancelled: lesson.students.filter(s => s.attendance.includes('cancelled')).length
        }
    };
});

// 3. Generate HTML
const htmlContent = `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Attendance Dashboard</title>
    <style>
        :root {
            --bg-color: #f3f4f6;
            --card-bg: #ffffff;
            --text-primary: #111827;
            --text-secondary: #6b7280;
            --accent: #2563eb;
            --border: #e5e7eb;
            --hover: #f9fafb;
        }
        body {
            font-family: 'Inter', system-ui, -apple-system, sans-serif;
            background-color: var(--bg-color);
            color: var(--text-primary);
            margin: 0;
            padding: 20px;
            line-height: 1.5;
        }
        .container { max-width: 1000px; margin: 0 auto; }
        
        /* Unit Section renamed to Course Card */
        .unit-section {
            background: #fff;
            border-radius: 8px;
            box-shadow: 0 1px 3px rgba(0,0,0,0.1);
            margin-bottom: 16px;
            border: 1px solid var(--border);
            overflow: hidden;
        }
        .unit-header {
            background: #f8fafc;
            padding: 12px 16px;
            cursor: pointer;
            border-bottom: 1px solid var(--border);
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        .unit-header:hover { background: #f1f5f9; }
        .unit-section.collapsed .unit-content { display: none; }
        
        /* Class Rows */
        .class-row {
            display: flex;
            align-items: flex-start;
            margin-bottom: 0;
            gap: 16px;
        }
        
        .class-meta {
            min-width: 140px;
            font-size: 0.9em;
            display: flex;
            flex-direction: column;
        }
        .class-students {
            flex: 1;
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
        }
        
        /* Student Pills */
        .student-pill {
            display: inline-flex;
            align-items: center;
            padding: 4px 10px;
            border-radius: 99px;
            font-size: 0.85em;
            border: 1px solid transparent;
            font-weight: 500;
        }
        .status-attended { background: #dcfce7; color: #166534; border-color: #bbf7d0; }
        .status-pending { background: #fef9c3; color: #854d0e; border-color: #fde047; }
        .status-cancelled { background: #fee2e2; color: #991b1b; border-color: #fecaca; }
        .status-na { background: #f3f4f6; color: #6b7280; border-color: #e5e7eb; }
        
        /* Controls */
        header { margin-bottom: 24px; }
        .controls {
            display: flex; gap: 12px; margin-top: 12px; flex-wrap: wrap; align-items: center;
            background: white; padding: 12px; border-radius: 8px; border: 1px solid var(--border);
        }
        input, select { padding: 6px 10px; border: 1px solid #d1d5db; border-radius: 6px; }
        .filter-group label { margin-left: 10px; font-size: 0.9em; cursor: pointer; }

    </style>
</head>
<body>

<div class="container">
    <header>
        <h1>Capstone Attendance: Last 5 Weeks</h1>
        <div class="controls">
            <input type="text" id="searchInput" placeholder="Search class or student..." onkeyup="render()">
            <button id="expandBtn" onclick="toggleAll()" style="cursor:pointer; font-weight:600; color:var(--accent); border:1px solid var(--accent); background:white;">Expand All</button>
            <div class="filter-group">
                <label style="margin-right:12px; font-weight:600; color:var(--text-secondary)">Filters:</label>
                <label><input type="checkbox" checked onchange="toggleFilter('primary')"> Primary (G3-6)</label>
                <label><input type="checkbox" checked onchange="toggleFilter('secondary')"> Secondary (G7+)</label>
                <label><input type="checkbox" checked onchange="toggleFilter('intensive')"> Intensive</label>
                <span style="border-left:1px solid #ccc; margin:0 8px; height:16px; display:inline-block"></span>
                <label><input type="checkbox" checked onchange="toggleFilter('attended')"> Attended</label>
                <label><input type="checkbox" checked onchange="toggleFilter('pending')"> Pending</label>
                <label><input type="checkbox" checked onchange="toggleFilter('cancelled')"> Cancelled</label>
            </div>
        </div>
    </header>

    <div id="grid" class="lessons-grid">
        <!-- Content Injected via JS -->
    </div>
</div>

<script>
    // DATA INJECTED BY BUILD SCRIPT
    const lessons = ${JSON.stringify(enrichedLessons)};
    
    // State
    let filters = { 
        attended: true, pending: true, cancelled: true,
        primary: true, secondary: true,
        intensive: true
    };
    let expandAllState = false;

    function toggleAll() {
        expandAllState = !expandAllState;
        
        // Use unit-section class which is now Course Card
        document.querySelectorAll('.unit-section').forEach(el => {
            if (expandAllState) el.classList.remove('collapsed');
            else el.classList.add('collapsed');
        });
        
        document.getElementById('expandBtn').innerText = expandAllState ? 'Collapse All' : 'Expand All';
    }

    function toggleFilter(type) {
        filters[type] = !filters[type];
        render(); // Trigger re-render
    }
    
    function formatDate(dateStr) { return dateStr; }

    function getStatusClass(status) {
        if (status === 'attended') return 'status-attended';
        if (status === 'pending') return 'status-pending';
        if (status.includes('cancelled')) return 'status-cancelled';
        return 'status-na';
    }

    function render() {
        const grid = document.getElementById('grid');
        const search = document.getElementById('searchInput').value.toLowerCase();
        
        grid.innerHTML = '';
        
        // 1. Filter
        const filtered = lessons.filter(l => {
            // Category Filter
            if (l.category === 'Primary' && !filters.primary) return false;
            if (l.category === 'Secondary' && !filters.secondary) return false;
            
            // Intensive Filter
            if (l.isIntensive && !filters.intensive) return false;

            // Search Filter
            const matchesSearch = l.parsedCode.toLowerCase().includes(search) || 
                                  l.students.some(s => s.name.toLowerCase().includes(search));
            
            return matchesSearch;
        });

        // 2. Group by CODE
        let structure = {};
        
        filtered.forEach(l => {
            const code = l.parsedCode || 'Unknown';
            if (!structure[code]) structure[code] = [];
            structure[code].push(l);
        });

        // Sort Codes (by most recent timestamp)
        const codes = Object.keys(structure).sort((a,b) => {
            const lastA = structure[a].reduce((max, l) => Math.max(max, l.timestamp), 0);
            const lastB = structure[b].reduce((max, l) => Math.max(max, l.timestamp), 0);
            return lastB - lastA;
        });

        if (codes.length === 0) {
            grid.innerHTML = '<div style="padding:20px; text-align:center; color:#666">No lessons match your filter.</div>';
            return;
        }
        
        // Generate HTML
        codes.forEach(codeKey => {
            const lessons = structure[codeKey];
            
            // Sort lessons Descending (Newest first)
            lessons.sort((a, b) => b.timestamp - a.timestamp);

            // Metadata from newest lesson
            const first = lessons[0];
            const day = first.dayOfWeek || '';
            const time = first.formattedTime || '';
            const grade = first.parsedLevel || '';
            const isIntensiveCode = first.isIntensive;
            const badge = isIntensiveCode ? '<span style="background:#f3e8ff; color:#6b21a8; padding:2px 6px; border-radius:4px; font-size:0.75em; margin-left:8px; border:1px solid #d8b4fe">Intensive</span>' : '';
            
            // Aggregate stats
            const totalStudents = lessons.reduce((acc, l) => acc + l.stats.total, 0);
            const totalAttended = lessons.reduce((acc, l) => acc + l.stats.attended, 0);

            // Course Card
            const codeDiv = document.createElement('div');
            codeDiv.className = 'unit-section ' + (expandAllState ? '' : 'collapsed'); 
            
            const codeHeader = document.createElement('div');
            codeHeader.className = 'unit-header'; 
            
            codeHeader.innerHTML = \`
                <div style="display:flex; flex-direction:column; gap:4px">
                    <div style="font-size:1.1em; font-weight:700; color:#111">
                        \${day} \${time} <span style="font-weight:400; color:#666">•</span> \${grade} \${badge}
                    </div>
                    <div style="font-size:0.85em; color:#666">
                        Code: <span style="font-family:monospace; color:#333">\${codeKey}</span> • \${lessons.length} classes
                    </div>
                </div>
                <div style="text-align:right">
                    <span style="font-size:0.9em; font-weight:600; color:var(--accent)">\${totalAttended}/\${totalStudents} Present</span>
                </div>
            \`;
            
            codeHeader.onclick = () => codeDiv.classList.toggle('collapsed');
            
            const codeContent = document.createElement('div');
            codeContent.className = 'unit-content'; 
            codeContent.style.padding = '0';

            // List classes
            lessons.forEach(l => {
                const classRow = document.createElement('div');
                classRow.className = 'class-row';
                classRow.style.padding = '12px 16px';
                classRow.style.borderBottom = '1px solid #eee';
                
                // Filter students logic again
                const visibleStudents = l.students.filter(s => {
                    let st = s.attendance;
                    if (st === 'attended' && !filters.attended) return false;
                    if (st === 'pending' && !filters.pending) return false;
                    if (st.includes('cancelled') && !filters.cancelled) return false;
                    return true;
                });

                // Student table
                const studentHtml = visibleStudents.map(s => \`
                    <div class="student-pill \${getStatusClass(s.attendance)}">
                        \${s.name}
                    </div>
                \`).join('');

                classRow.innerHTML = \`
                    <div class="class-meta" style="min-width:160px">
                        <span style="font-weight:700; color:var(--accent); margin-bottom:2px">Unit \${l.unit}</span>
                        <span style="font-weight:500">\${l.parsedDatetime}</span>
                    </div>
                    <div class="class-students">
                        \${studentHtml || '<span style="color:#999; font-size:0.8em">No visible students</span>'}
                    </div>
                \`;
                codeContent.appendChild(classRow);
            });
            
            codeDiv.appendChild(codeHeader);
            codeDiv.appendChild(codeContent);
            grid.appendChild(codeDiv);
        });
    }

    render();
</script>
</body>
</html>
`;

fs.writeFileSync(OUTPUT_FILE, htmlContent);
console.log(`Dashboard generated at ${path.resolve(OUTPUT_FILE)}`);
