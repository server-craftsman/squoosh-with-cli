const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const INPUT_DIR = './upload';
const OUTPUT_DIR = './output';
const TARGET_WIDTH = 540;
const TARGET_HEIGHT = 1000;
const MAX_SIZE_KB = 150;

const EXCLUDE_DIRS = ['.tmb', '.thumbnails', 'thumbs', 'thumb', 'cache', 'temp', '.tmp', '.trash'];
const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];

function getAllImages(dir) {
    let results = [];
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
        console.warn(`  ⚠ Cannot read dir: ${dir}`);
        return results;
    }
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (EXCLUDE_DIRS.includes(entry.name.toLowerCase())) continue;
            results = results.concat(getAllImages(fullPath));
        } else {
            const ext = path.extname(entry.name).toLowerCase();
            if (IMAGE_EXTS.includes(ext)) results.push(fullPath);
        }
    }
    return results;
}

function getFileSizeKB(filePath) {
    return fs.statSync(filePath).size / 1024;
}

async function compressPNG(inputPath, outputPath, maxSizeKB) {
    const originalKB = getFileSizeKB(inputPath);
    let width = TARGET_WIDTH;
    let height = TARGET_HEIGHT;
    const step = 50;
    const minSize = 100;

    while (width >= minSize) {
        await sharp(inputPath)
            // .resize(width, height, { fit: 'inside', withoutEnlargement: true })
            .resize(1000, null, { withoutEnlargement: true })
            .png({ compressionLevel: 9, effort: 10, palette: true, quality: 80, dither: 0 })
            .toFile(outputPath);

        const sizeKB = getFileSizeKB(outputPath);

        // Nếu output lớn hơn gốc → dùng file gốc luôn, không nén
        if (sizeKB >= originalKB) {
            fs.copyFileSync(inputPath, outputPath);
            return originalKB;
        }

        if (sizeKB <= maxSizeKB) return sizeKB;

        width -= step;
        height -= step;
    }

    // Sau tất cả vòng lặp, nếu vẫn lớn hơn gốc thì copy gốc
    const finalKB = getFileSizeKB(outputPath);
    if (finalKB >= originalKB) {
        fs.copyFileSync(inputPath, outputPath);
        return originalKB;
    }

    return finalKB;
}

async function compressImage(inputPath, outputPath, ext, quality) {
    const image = sharp(inputPath).resize(TARGET_WIDTH, TARGET_HEIGHT, {
        fit: 'inside',
        withoutEnlargement: true,
    });

    if (ext === '.webp') {
        await image.webp({ quality }).toFile(outputPath);
    } else if (ext === '.png') {
        await image
            .png({ compressionLevel: 9, effort: 10, palette: true, quality, dither: 0 })
            .toFile(outputPath);
    } else {
        await image.jpeg({ quality, mozjpeg: true }).toFile(outputPath);
    }
}

async function processImage(inputPath, index, total) {
    const ext = path.extname(inputPath).toLowerCase();
    const relPath = path.relative(INPUT_DIR, inputPath);
    const outputDir = path.join(OUTPUT_DIR, path.relative(INPUT_DIR, path.dirname(inputPath)));
    const outputPath = path.join(outputDir, path.basename(inputPath));
    const originalKB = getFileSizeKB(inputPath).toFixed(1);

    process.stdout.write(`[${index}/${total}] ${relPath} (${originalKB} KB) → `);

    fs.mkdirSync(outputDir, { recursive: true });

    try {
        // PNG: dùng logic riêng vì không có lossy quality
        if (ext === '.png') {
            const finalKB = await compressPNG(inputPath, outputPath, MAX_SIZE_KB);
            const flag = finalKB <= MAX_SIZE_KB ? '✓' : '⚠';
            console.log(`${flag} ${finalKB.toFixed(1)} KB`);
            return true;
        }

        // JPG / WEBP: binary search quality
        let lo = 20, hi = 95, bestQuality = 95;

        await compressImage(inputPath, outputPath, ext, hi);
        let sizeKB = getFileSizeKB(outputPath);

        if (sizeKB <= MAX_SIZE_KB) {
            console.log(`✓ ${sizeKB.toFixed(1)} KB (quality ${hi})`);
            return true;
        }

        while (lo <= hi) {
            const mid = Math.floor((lo + hi) / 2);
            await compressImage(inputPath, outputPath, ext, mid);
            sizeKB = getFileSizeKB(outputPath);
            if (sizeKB <= MAX_SIZE_KB) { bestQuality = mid; lo = mid + 1; }
            else hi = mid - 1;
        }

        await compressImage(inputPath, outputPath, ext, bestQuality);
        sizeKB = getFileSizeKB(outputPath);
        const flag = sizeKB <= MAX_SIZE_KB ? '✓' : '⚠';
        console.log(`${flag} ${sizeKB.toFixed(1)} KB (quality ${bestQuality})`);
        return true;
    } catch (e) {
        console.log(`✗ FAILED — ${e.message}`);
        return false;
    }
}

async function main() {
    const files = getAllImages(INPUT_DIR);
    console.log(`Found ${files.length} images...\n`);

    let success = 0, fail = 0;

    for (let i = 0; i < files.length; i++) {
        const ok = await processImage(files[i], i + 1, files.length);
        ok ? success++ : fail++;
    }

    console.log(`\n✅ Done! ${success} succeeded, ${fail} failed.`);
    console.log(`Output: ${path.resolve(OUTPUT_DIR)}`);
}

main();