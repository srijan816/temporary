const puppeteer = require('puppeteer');
const fs = require('fs');

// Config
const CONFIG = {
    semWeeksToScrape: 7, // Current week + 6 previous weeks to scrape (current + 4 previous)
    baseUrl: 'https://ec2-54-179-172-67.ap-southeast-1.compute.amazonaws.com/toolbox/',
    creds: {
        user: 'srijan@capstoneprep.com',
        pass: 'kjpUeCa'
    },
    headless: false // Set to true for headless mode
};

// Helper: pause
const delay = (ms) => new Promise(r => setTimeout(r, ms));

async function login(page) {
    console.log('Navigating to login page...');
    await page.goto(CONFIG.baseUrl, { waitUntil: 'domcontentloaded', timeout: 180000 });

    // Check if we need to login
    const emailField = await page.$('#email');
    if (emailField) {
        console.log('Login form detected, entering credentials...');

        // Click and type email
        await page.click('#email');
        await page.type('#email', CONFIG.creds.user, { delay: 30 });

        // The password field might be #passwordFake initially, click to reveal real one
        const passwordFake = await page.$('#passwordFake');
        if (passwordFake) {
            await passwordFake.click();
            await delay(500);
        }

        // Now type into #password
        const passwordField = await page.$('#password');
        if (passwordField) {
            await passwordField.click();
            await page.type('#password', CONFIG.creds.pass, { delay: 30 });
        }

        // Click submit and wait for URL change (not full navigation)
        console.log('Clicking login...');
        await page.click('#btnSubmit');

        // Wait for URL to change from login page, with timeout
        const startTime = Date.now();
        while (Date.now() - startTime < 60000) { // 60 second timeout
            await delay(1000);
            const currentUrl = page.url();
            if (currentUrl.includes('/home') || !currentUrl.includes('login')) {
                console.log('Login successful, URL changed.');
                break;
            }
        }
    }

    await delay(3000);
    console.log(`Current URL after login: ${page.url()}`);
}

async function switchToWeekView(page) {
    console.log('Switching to Week view...');

    // Look for the "Week" link and click it
    const weekLink = await page.$('a[href*="changeView(\'week\'"]');
    if (weekLink) {
        await weekLink.click();
        await delay(3000);
        console.log('Clicked Week link.');
    } else {
        // Fallback: use evaluate to call changeView directly
        await page.evaluate(() => {
            if (typeof changeView === 'function') {
                changeView('week', '0');
            }
        });
        await delay(3000);
    }

    // Wait for lessons to appear (they load via AJAX)
    console.log('Waiting for lessons to load...');
    try {
        await page.waitForSelector('a.nyroModal.block', { timeout: 15000 });
        console.log('Lessons loaded.');
    } catch (e) {
        console.log('WARNING: No lessons found after waiting. Checking DOM...');
        // Additional wait
        await delay(5000);
    }
}

async function navigateToPreviousWeek(page) {
    // First, ensure we're still in Week view (modal interactions might change view)
    let currentPrevHref = await page.evaluate(() => {
        const prev = document.querySelector('a.prev');
        return prev ? prev.getAttribute('href') : null;
    });

    // If href is null or contains 'date' instead of 'week', we need to switch back to week view
    if (!currentPrevHref || currentPrevHref.includes('date')) {
        console.log('  Detected Date view or no nav, switching back to Week view...');

        try {
            // changeView causes navigation, so we need to handle context destruction
            await Promise.race([
                page.evaluate(() => {
                    if (typeof changeView === 'function') {
                        changeView('week', '0');
                    }
                }),
                delay(5000) // timeout fallback
            ]);
        } catch (e) {
            // Context destroyed is expected during navigation
            console.log('  Page navigating...');
        }

        // Wait for page to settle and a.prev to appear
        await delay(3000);

        // Wait for the a.prev link to appear with 'week' in href
        let attempts = 0;
        while (attempts < 20) {
            try {
                currentPrevHref = await page.evaluate(() => {
                    const prev = document.querySelector('a.prev');
                    return prev ? prev.getAttribute('href') : null;
                });
                if (currentPrevHref && currentPrevHref.includes('week')) {
                    console.log('  Week view loaded.');
                    break;
                }
            } catch (e) {
                // Context might still be rebuilding
            }
            await delay(500);
            attempts++;
        }
    }

    // Get current href of a.prev to verify navigation worked
    const beforeHref = await page.evaluate(() => {
        const prev = document.querySelector('a.prev');
        return prev ? prev.getAttribute('href') : null;
    });

    console.log(`  Current a.prev href: ${beforeHref}`);

    if (!beforeHref) {
        console.log('  ERROR: No a.prev link found!');
        return false;
    }

    // Check if we're in week view (href should contain 'week')
    if (!beforeHref.includes('week')) {
        console.log('  ERROR: Not in week view! href does not contain "week"');
        return false;
    }

    // Click using JavaScript instead of Puppeteer click
    try {
        await page.evaluate(() => {
            const prev = document.querySelector('a.prev');
            if (prev) prev.click();
        });
    } catch (e) {
        // Context destroyed is expected during navigation
        console.log('  Click caused navigation...');
    }

    // Wait for page to settle
    await delay(4000);

    // Wait for the href to change (indicates AJAX load complete)
    let attempts = 0;
    let lastHref = null;
    while (attempts < 40) { // Max 20 seconds
        try {
            const afterHref = await page.evaluate(() => {
                const prev = document.querySelector('a.prev');
                return prev ? prev.getAttribute('href') : null;
            });

            lastHref = afterHref;

            if (afterHref && afterHref !== beforeHref && afterHref.includes('week')) {
                console.log(`  Navigation confirmed. New href: ${afterHref}`);
                await delay(1000); // Small extra wait for DOM to settle
                return true;
            }

            if (attempts === 15) {
                console.log(`  Still waiting... current: ${afterHref}, expected change from: ${beforeHref}`);
            }
        } catch (e) {
            // Context might still be rebuilding
            if (attempts === 10) {
                console.log('  Context still rebuilding...');
            }
        }
        await delay(500);
        attempts++;
    }

    // Fallback: Check if we can find lessons, if so, assume navigation worked
    console.log('  Trying fallback: checking for lessons...');
    try {
        const lessonCount = await page.$$eval('a.nyroModal.block', els => els.length);
        if (lessonCount > 0) {
            console.log(`  Fallback success: Found ${lessonCount} lessons.`);
            return true;
        }
    } catch (e) {
        console.log('  Fallback failed to query lessons.');
    }

    console.log('  WARNING: Navigation did not seem to change the week.');
    return false;
}

async function extractLessonsFromCurrentWeek(page, weekLabel) {
    const log = (msg) => console.log(`[${weekLabel}] ${msg}`);

    // Wait for the schedule to load
    await delay(2000);

    // Log the current week dates for verification
    const weekDates = await page.evaluate(() => {
        const ths = Array.from(document.querySelectorAll('.schedule th'));
        return ths.slice(0, 7).map(th => th.innerText.trim()).join(', ');
    });
    log(`Week dates: ${weekDates}`);

    // Get all UNIQUE lesson IDs (each lesson has id like lessonLink_169420)
    const lessonIds = await page.$$eval('a.nyroModal.block[id^="lessonLink"]', els => {
        const ids = els.map(el => el.id);
        return [...new Set(ids)]; // Remove duplicates
    });
    log(`Found ${lessonIds.length} unique lessons.`);

    const lessonsData = [];
    const processedContent = new Set(); // Track content signature

    for (let i = 0; i < lessonIds.length; i++) {
        const lessonId = lessonIds[i];

        // 1. Ensure we are in Week View before trying to find the lesson
        // because closing the modal might have auto-switched to Day View
        let inWeekView = await page.evaluate(() => {
            const prev = document.querySelector('a.prev');
            const href = prev ? prev.getAttribute('href') : '';
            return href && href.includes('week');
        });

        if (!inWeekView) {
            log(`Detected view change (Day View?), switching back to Week View...`);

            let restored = false;
            for (let retry = 0; retry < 3; retry++) {
                await page.evaluate(() => {
                    if (typeof changeView === 'function') changeView('week');
                    else {
                        const weekLink = document.querySelector("a[href*='changeView'][href*='week']");
                        if (weekLink) weekLink.click();
                    }
                });
                await delay(3000);

                // Re-verify
                inWeekView = await page.evaluate(() => {
                    const prev = document.querySelector('a.prev');
                    const href = prev ? prev.getAttribute('href') : '';
                    return href && href.includes('week');
                });

                if (inWeekView) {
                    restored = true;
                    break;
                }
                log(`  Restoration attempt ${retry + 1} failed...`);
            }

            if (!restored) {
                log('Failed to restore Week View after 3 attempts, trying next iteration...');
                continue;
            }
        }

        // 2. Query the specific lesson by ID
        const lesson = await page.$(`#${lessonId}`);
        if (!lesson) {
            log(`Lesson ${lessonId} not found (DOM changed?), skipping.`);
            continue;
        }

        try {
            // Get lesson text for logging
            const lessonText = await lesson.evaluate(el => el.innerText.trim().replace(/\n/g, ' ').substring(0, 50));
            log(`Processing (${i + 1}/${lessonIds.length}): ${lessonText}...`);

            // Scroll into view and click
            await lesson.evaluate(el => el.scrollIntoView({ block: 'center' }));
            await delay(500);
            await lesson.click();

            // Wait for the nyroModal to appear
            try {
                await page.waitForSelector('.nyroModalCont', { visible: true, timeout: 10000 });
            } catch (e) {
                log(`Modal didn't open. Pressing Escape and continuing...`);
                await page.keyboard.press('Escape');
                await delay(500);
                continue;
            }

            // Wait longer for modal content to fully load
            await delay(2000);

            // Click the "Students" tab to ensure we're on the right tab
            const studentsTab = await page.$('a[href="#tabs-1"], .ui-tabs-anchor:first-child');
            if (studentsTab) {
                await studentsTab.click();
                await delay(800);
            }

            // Extract lesson details from the modal
            const info = await page.evaluate(() => {
                // The header contains lesson details
                const headerEl = document.querySelector('#boxHeaderText, .nyroModalTitle, .nyroModalHeader');
                const header = headerEl ? headerEl.innerText.trim() : '';

                // Find students table - specifically in #tabs-1 which is the Students panel
                const students = [];
                const studentsPanel = document.querySelector('#tabs-1');
                if (studentsPanel) {
                    const rows = studentsPanel.querySelectorAll('tr.contentTableRow');
                    rows.forEach(row => {
                        const cells = row.querySelectorAll('td');
                        if (cells.length >= 4) {
                            // Column 0: Student name
                            // Column 3: Attendance status
                            const nameCell = cells[0].querySelector('a');
                            const name = nameCell ? nameCell.innerText.trim() : '';
                            const attendanceCell = cells[3];
                            const attendance = attendanceCell ? attendanceCell.innerText.trim() : '';
                            if (name && name.length > 0) {
                                students.push({ name, attendance });
                            }
                        }
                    });
                }

                return { header, students };
            });

            // Create a signature of the content to detect duplicates
            // We use Header + Student Names + Statuses to ensure it's truly unique content
            const contentSig = info.header + JSON.stringify(info.students);

            if (info.header.includes('ASSIGN HOMEWORK')) {
                log(`Skipped: ASSIGN HOMEWORK modal (wrong content)`);
            } else if (processedContent.has(contentSig)) {
                log(`Skipped duplicate content.`);
            } else {
                log(`Extracted: "${info.header.substring(0, 60)}" with ${info.students.length} students`);
                lessonsData.push(info);
                processedContent.add(contentSig);
            }

            // Close the modal more aggressively to prevent caching
            try {
                // First try clicking the close button
                const closeBtn = await page.$('.nyroModalClose');
                if (closeBtn) {
                    await closeBtn.click();
                } else {
                    await page.keyboard.press('Escape');
                }
            } catch (e) {
                await page.keyboard.press('Escape');
            }
            await delay(500);

            // Wait for modal to fully disappear from DOM
            try {
                await page.waitForSelector('.nyroModalCont', { hidden: true, timeout: 5000 });
            } catch (e) {
                await page.keyboard.press('Escape');
                await delay(500);
            }

            // Extra delay to let the page fully reset
            await delay(2000);

        } catch (e) {
            log(`Error processing ${lessonId}: ${e.message}`);
            await page.keyboard.press('Escape');
            await delay(500);
        }
    }

    return lessonsData;
}

(async () => {
    console.log('='.repeat(60));
    console.log('Starting Attendance Scraper - Sequential Mode');
    console.log(`Scraping ${CONFIG.semWeeksToScrape} weeks`);
    console.log('='.repeat(60));

    const browser = await puppeteer.launch({
        headless: CONFIG.headless,
        ignoreHTTPSErrors: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--ignore-certificate-errors']
    });

    const page = await browser.newPage();
    const mainPageId = page.target()._targetId; // Store main page ID

    // Handle popups (Google Sign-in) - set up AFTER main page is created
    browser.on('targetcreated', async (target) => {
        if (target.type() === 'page') {
            const targetId = target._targetId;
            // Don't close our main page!
            if (targetId === mainPageId) return;

            const url = target.url();
            if (url.includes('google.com') || url.includes('accounts.google') || url === 'about:blank') {
                console.log(`Closing popup: ${url.substring(0, 50)}...`);
                try {
                    const popupPage = await target.page();
                    if (popupPage) await popupPage.close();
                } catch (e) { }
            }
        }
    });

    await page.setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36');
    await page.setViewport({ width: 1400, height: 900 });

    let allLessonsData = [];
    try {
        if (fs.existsSync('attendance_multi_week.json')) {
            const temp = JSON.parse(fs.readFileSync('attendance_multi_week.json', 'utf8'));
            // Keep weeks 0 to -4
            allLessonsData = temp.filter(l => l.week > -5);
            console.log(`Loaded existing data: Kept ${allLessonsData.length} lessons from Weeks 0 to -4.`);
        }
    } catch (e) {
        console.log('Error loading existing data, starting fresh.', e);
    }

    try {
        // Login
        await login(page);

        // Close any extra tabs/popups
        const pages = await browser.pages();
        for (const p of pages) {
            if (p !== page) {
                try { await p.close(); } catch (e) { }
            }
        }
        await page.bringToFront();

        // Switch to Week view
        await switchToWeekView(page);

        // Scrape current week first (Week 0)
        console.log('\n--- Scraping Week 0 (Current Week) ---');
        // SKIP logic: if we already have it
        if (CONFIG.semWeeksToScrape <= 5 && allLessonsData.some(l => l.week === 0)) {
            console.log('Skipping Week 0 (Already have data).');
        } else if (true) { // Force skip for this specific resume task
            console.log('Skipping Week 0 (Resume mode: targeting Week -5, -6).');
        } else {
            const week0Data = await extractLessonsFromCurrentWeek(page, 'Week 0');
            allLessonsData.push(...week0Data.map(d => ({ ...d, week: 0 })));
        }

        // Navigate back and scrape previous weeks
        for (let weekOffset = 1; weekOffset < CONFIG.semWeeksToScrape; weekOffset++) {
            console.log(`\n--- Navigating to Week -${weekOffset} ---`);

            const navigated = await navigateToPreviousWeek(page);
            if (!navigated) {
                console.log(`WARNING: Could not navigate to week -${weekOffset}. Stopping.`);
                break;
            }

            // Resume Logic: Only scrape if Week is -5 or -6
            if (weekOffset < 5) {
                console.log(`Skipping scraping for Week -${weekOffset} (Resume mode).`);
                continue;
            }

            console.log(`--- Scraping Week -${weekOffset} ---`);
            const weekData = await extractLessonsFromCurrentWeek(page, `Week -${weekOffset}`);
            allLessonsData.push(...weekData.map(d => ({ ...d, week: -weekOffset })));

            // Incremental save just in case
            fs.writeFileSync('attendance_multi_week.json', JSON.stringify(allLessonsData, null, 2));
            console.log(`Saved progress (Total: ${allLessonsData.length} lessons).`);
        }


        console.log('\n' + '='.repeat(60));
        console.log(`TOTAL: Scraped ${allLessonsData.length} lessons across ${CONFIG.semWeeksToScrape} weeks`);

        // Deduplicate: remove entries with the same content
        const seen = new Set();
        const uniqueLessons = allLessonsData.filter(lesson => {
            // Create a unique key from header + students
            const key = lesson.header.trim() + JSON.stringify(lesson.students);
            if (seen.has(key)) {
                return false; // Skip duplicate
            }
            seen.add(key);
            return true;
        });

        console.log(`After deduplication: ${uniqueLessons.length} unique lessons`);

        // Save to file
        fs.writeFileSync('attendance_multi_week.json', JSON.stringify(uniqueLessons, null, 2));
        console.log('Saved to attendance_multi_week.json');
        console.log('='.repeat(60));

    } catch (e) {
        console.error('Fatal Error:', e);
    } finally {
        await browser.close();
    }
})();
