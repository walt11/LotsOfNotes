'use strict';
function scanBounds(image) {
    const canvas = el('canvas'),
        w = (canvas.width = 160),
        h = (canvas.height = 160),
        ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const brightness = (x, y) => {
        const i = (x + y * w) * 4;
        return (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
    };
    const bg = [brightness(1, 1), brightness(w - 2, 1), brightness(1, h - 2), brightness(w - 2, h - 2)].sort(
        (a, b) => a - b,
    )[2];
    const points = [],
        scores = [Infinity, Infinity, Infinity, Infinity];
    let count = 0;
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            if (brightness(x, y) < Math.max(130, bg + 32)) continue;
            count++;
            [x + y, y - x, -x - y, x - y].forEach((d, i) => {
                if (d < scores[i]) {
                    scores[i] = d;
                    points[2 * i] = Math.min(1, Math.max(0, (x + (i === 0 || i === 3 ? -2 : 3)) / w));
                    points[2 * i + 1] = Math.min(1, Math.max(0, (y + (i < 2 ? -2 : 3)) / h));
                }
            });
        }
    return count > w * h * 0.15 && validCrop(points) ? points : [0, 0, 1, 0, 1, 1, 0, 1];
}
function validCrop(p) {
    return [0, 2, 4, 6].every((i) => {
        const j = (i + 2) % 8,
            k = (i + 4) % 8;
        return (p[j] - p[i]) * (p[k + 1] - p[i + 1]) - (p[j + 1] - p[i + 1]) * (p[k] - p[i]) > 0.01;
    });
}
function scanner(newNote = false) {
    const target = current.note,
        pages = [],
        canvas = el('canvas'),
        ctx = canvas.getContext('2d'),
        sources = new Set();
    let at = 0,
        image,
        reading = false,
        handle = -1,
        load = 0;
    const bar = (...kids) => el('div', 'captureBar', ...kids);
    let header, closed = false;
    function present(...contents) {
        modal(...contents);
        header = sheet.firstElementChild;
    }
    const active = () => !closed && !locked && sheet.open &&
        target === current.note && sheet.firstElementChild === header;
    function discard(ids) {
        if (ids.length) native('discardScan', { ids }).catch(() => {});
    }
    function finishScan() {
        // A previous dialog's close event can arrive after showModal().
        if (active()) return;
        closed = true;
        sheet.removeEventListener('close', finishScan);
        discard([...sources]);
        sources.clear();
    }
    function paint() {
        const { turns, gray, corners: p } = pages[at];
        const w = image.width,
            h = image.height;
        canvas.width = turns % 2 ? h : w;
        canvas.height = turns % 2 ? w : h;
        canvas.style.aspectRatio = canvas.width + '/' + canvas.height;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((Math.PI / 2) * turns);
        ctx.translate(-w / 2, -h / 2);
        ctx.filter = gray ? 'grayscale(1)' : 'none';
        ctx.drawImage(image, 0, 0);
        ctx.filter = 'none';
        ctx.strokeStyle = '#1596ff';
        ctx.lineWidth = 5;
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        for (let i = 0; i < 8; i += 2) ctx.lineTo(p[i] * w, p[i + 1] * h);
        ctx.closePath();
        ctx.stroke();
        for (let i = 0; i < 8; i += 2) {
            ctx.beginPath();
            ctx.arc(p[i] * w, p[i + 1] * h, Math.min(w, h) * 0.026, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        }
    }
    function point(e) {
        const r = canvas.getBoundingClientRect();
        const p = new DOMPoint(
            ((e.clientX - r.left) * canvas.width) / r.width,
            ((e.clientY - r.top) * canvas.height) / r.height,
        ).matrixTransform(ctx.getTransform().inverse());
        return [p.x / image.width, p.y / image.height].map((n) => Math.max(0, Math.min(1, n)));
    }
    canvas.onpointerdown = (e) => {
        const [x, y] = point(e),
            p = pages[at].corners;
        const d = (i) => Math.hypot(x - p[i], y - p[i + 1]);
        handle = [0, 2, 4, 6].sort((a, b) => d(a) - d(b))[0];
        if (d(handle) < 0.19) canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove = (e) => {
        if (!canvas.hasPointerCapture(e.pointerId)) return;
        const p = pages[at].corners.slice();
        p.splice(handle, 2, ...point(e));
        if (validCrop(p)) {
            pages[at].corners = p;
            paint();
        }
    };
    async function add(camera) {
        if (reading || pages.length >= 12) return toast('Up to 12 pages per PDF');
        reading = true;
        try {
            const files = camera
                ? [await native('camera', { scan: true })]
                : await native('pick', { mime: 'image/*', scan: true });
            if (!active()) {
                discard((files || []).filter(Boolean).map(f => f.id));
                finishScan();
                return;
            }
            for (const f of files || []) {
                if (!f) continue;
                sources.add(f.id);
                if (pages.length >= 12) {
                    toast('Up to 12 pages per PDF');
                    continue;
                }
                pages.push({ id: f.id, gray: false, turns: 0 });
                at = pages.length - 1;
            }
        } finally {
            reading = false;
        }
        if (active()) await show();
    }
    async function save() {
        if (reading) return;
        if (target !== current.note || locked) throw Error('Return to the original note before scanning.');
        reading = true;
        try {
            const pdf = await native('scanPdf', {
                pages: pages.map((p) => ({ corners: [0, 0, 1, 0, 1, 1, 0, 1], ...p })),
            });
            if (!active()) return release([pdf]);
            close();
            await attach([pdf], newNote, target);
        } finally {
            reading = false;
        }
    }
    function move(n) {
        [pages[at], pages[n]] = [pages[n], pages[at]];
        at = n;
        return show();
    }
    async function show() {
        const ticket = ++load,
            page = pages[at];
        const addBar = bar(
            button('Take photo', () => add(true)),
            button('Choose photos', () => add(false)),
        );
        if (!page)
            return present(
                'Scan document',
                text('Add up to 12 pages. Images are processed on this device.'),
                addBar,
            );
        const nav = bar(
            at > 0 &&
                button('Previous', () => {
                    at--;
                    return show();
                }),
            text(at + 1 + ' / ' + pages.length),
            at < pages.length - 1 &&
                button('Next', () => {
                    at++;
                    return show();
                }),
        );
        const remove = button('Remove page', () => {
            pages.splice(at, 1);
            at = Math.max(0, at - 1);
            return show();
        });
        present('Scan document', nav, text('Loading page…'), remove);
        const img = new Image();
        try {
            img.src = (
                await native('preview', { scan: true, id: page.id, kind: 'image', side: 850 })
            ).dataUrl;
            await img.decode();
        } catch {
            if (ticket === load && active()) present('Unsupported image', nav, card(remove));
            return;
        }
        if (ticket !== load || !active()) return;
        image = img;
        page.corners ??= scanBounds(img);
        paint();
        present(
            'Scan document',
            nav,
            canvas,
            text('Drag the four corners to adjust the crop.'),
            bar(
                button('Rotate', () => {
                    page.turns = (page.turns + 1) % 4;
                    paint();
                }),
                button(page.gray ? 'Use color' : 'Grayscale', () => {
                    page.gray = !page.gray;
                    return show();
                }),
                button('Full page', () => {
                    page.corners = [0, 0, 1, 0, 1, 1, 0, 1];
                    paint();
                }),
                button('Auto crop', () => {
                    page.corners = scanBounds(image);
                    paint();
                }),
            ),
            bar(
                at > 0 && button('Move earlier', () => move(at - 1)),
                at < pages.length - 1 && button('Move later', () => move(at + 1)),
                remove,
            ),
            addBar,
            card(button('Insert PDF', save)),
        );
    }
    sheet.addEventListener('close', finishScan);
    return show();
}
function drawing(newNote = false) {
    const canvas = el('canvas'),
        ctx = canvas.getContext('2d'),
        target = current.note;
    canvas.width = canvas.height = 1080;
    const width = field('Stroke width', '6', 'range'),
        color = field('Ink color', '#1459a6', 'color');
    width.min = 1;
    width.max = 48;
    let strokes = [],
        redo = [],
        eraser = false,
        active = null;
    function draw(s, i) {
        const [x, y, p] = s.points[i],
            from = s.points[i - 1] || [x + 0.01, y];
        ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
        ctx.strokeStyle = s.color;
        ctx.lineCap = 'round';
        ctx.lineWidth = s.width * p;
        ctx.beginPath();
        ctx.moveTo(from[0], from[1]);
        ctx.lineTo(x, y);
        ctx.stroke();
    }
    function repaint() {
        ctx.clearRect(0, 0, 1080, 1080);
        strokes.forEach((s) => s.points.forEach((_, i) => draw(s, i)));
    }
    function append(e) {
        if (e.pointerId !== active) return;
        const rect = canvas.getBoundingClientRect(),
            s = strokes.at(-1);
        s.points.push([
            ((e.clientX - rect.left) * 1080) / rect.width,
            ((e.clientY - rect.top) * 1080) / rect.height,
            e.pointerType === 'pen' ? Math.max(0.2, e.pressure * 1.7) : 1,
        ]);
        draw(s, s.points.length - 1);
    }
    canvas.onpointerdown = (e) => {
        if (active !== null) return;
        active = e.pointerId;
        canvas.setPointerCapture(active);
        redo = [];
        strokes.push({
            erase: eraser || e.button === 5,
            color: color.value,
            width: eraser ? Math.max(32, +width.value) : +width.value,
            points: [],
        });
        append(e);
    };
    canvas.onpointermove = append;
    canvas.onlostpointercapture = (e) => {
        if (active === e.pointerId) active = null;
    };
    const mode = button('Eraser', () => {
        eraser = !eraser;
        mode.textContent = eraser ? 'Pen' : 'Eraser';
        mode.setAttribute('aria-label', mode.textContent);
    });
    modal(
        'Drawing',
        canvas,
        el('div', 'captureBar', color, width),
        el(
            'div',
            'captureBar',
            mode,
            button('Undo', () => {
                if (strokes.length && active === null) {
                    redo.push(strokes.pop());
                    repaint();
                }
            }),
            button('Redo', () => {
                if (redo.length && active === null) {
                    strokes.push(redo.pop());
                    repaint();
                }
            }),
            button('Clear', () => {
                if (active === null) {
                    redo.push(...strokes.reverse());
                    strokes = [];
                    repaint();
                }
            }),
        ),
        card(
            button('Insert drawing', async () => {
                if (!strokes.length) return toast('Draw something first');
                // Ink on a clear background is unreadable in a dark note.
                const paper = el('canvas'),
                    page = paper.getContext('2d');
                paper.width = paper.height = 1080;
                page.fillStyle = '#fff';
                page.fillRect(0, 0, 1080, 1080);
                page.drawImage(canvas, 0, 0);
                const item = await native('drawing', { png: paper.toDataURL().split(',')[1] });
                close();
                await attach([item], newNote, target);
            }),
        ),
    );
}

// Persist incoming shares before presenting them. An interrupted import leaves
// either the original request or the new note and its resources in SQLite.
async function sharedIntent(value, files) {
    if (!value && !files.length) return;
    const item = { id: uid(), space: prefs.space, value, files, received: Date.now() };
    await lib.configure({ inboxQueue: [...(prefs.inboxQueue || []), item] });
    if (locked) {
        delayed = captureInbox;
        return;
    }
    showCapture(item);
}
function captureInbox() {
    const queue = prefs.inboxQueue || [];
    modal(
        'Capture inbox',
        queue.length
            ? card(
                  ...queue.map((item) =>
                      button(
                          (item.files[0]?.title || item.value.slice(0, 70)) +
                              ' · ' +
                              new Date(item.received).toLocaleString(),
                          () => showCapture(item),
                      ),
                  ),
              )
            : text('No pending captures.'),
    );
}
function showCapture(item) {
    const { value, files } = item;
    modal(
        'Save to LotsOfNotes',
        text(value.slice(0, 300)),
        text(files.map((f) => f.title).join('\n')),
        text('Private capture destination · ' + spaceTitle()),
        card(
            button('Create note', () => saveCapture(item)),
            button('Review later', close),
            button(
                'Discard capture',
                () =>
                    confirmAction(
                        'Discard this capture?',
                        'The original in the sending app is unaffected.',
                        'Discard',
                        async () => {
                            await lib.configure({
                                inboxQueue: prefs.inboxQueue.filter((c) => c.id !== item.id),
                            });
                            release(item.files);
                            captureInbox();
                        },
                    ),
                'danger',
            ),
        ),
    );
}
async function saveCapture(item) {
    if (locked || busy || autoRunning) throw Error('Wait for sync to finish. Retry from Capture inbox.');
    await flush();
    for (const f of item.files)
        if (lib.get(f.id) || !(await native('exists', { id: f.id })))
            throw Error('File unavailable. Your capture remains in the inbox.');
    const parent = await privateDestination(),
        book = lib.get(parent);
    if (
        locked ||
        !lib.writable(book) ||
        shared(book) ||
        lib.protected(book) ||
        !prefs.inboxQueue?.includes(item)
    )
        throw Error('Review the private destination before retrying.');
    const children = [],
        body = el('div');
    for (const line of item.value.split(/\r?\n/)) body.append(el('p', '', line));
    for (const f of item.files) {
        const image = f.mime.startsWith('image/'),
            link = el(image ? 'img' : 'a');
        if (image) link.alt = f.title;
        else link.textContent = f.title;
        link.setAttribute(image ? 'src' : 'href', ':/' + f.id);
        body.append(el('p', '', link));
        children.push(
            make(
                4,
                f.title,
                {
                    mime: f.mime,
                    size: String(f.size),
                    file_extension: f.title.includes('.') ? f.title.split('.').pop() : '',
                    encryption_blob_encrypted: '0',
                },
                '',
                f.id,
            ),
        );
    }
    const note = make(
        1,
        item.files[0]?.title || '',
        { parent_id: parent, markup_language: '2' },
        body.innerHTML,
    );
    const inboxQueue = prefs.inboxQueue.filter((c) => c !== item);
    await lib.save(...children, note, { ...prefs, inboxQueue });
    prefs.inboxQueue = inboxQueue;
    close();
    stack = [];
    current = { scope: 'home', query: '' };
    render();
    await openNote(note);
}
