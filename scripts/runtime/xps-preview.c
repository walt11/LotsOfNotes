// SPDX-License-Identifier: AGPL-3.0-or-later
// One-shot filter. Input is an XPS package on stdin, never a URL or path.
// Output matches LotsAttachmentPreview: big-endian page count then a PNG.
#include <mupdf/fitz.h>
#include <arpa/inet.h>
#include <malloc/malloc.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

// Only the XPS stream entry point, no general document handlers or scripting.
extern fz_document *xps_open_document_with_stream(fz_context *, fz_stream *);
enum { input_limit = 64 << 20, heap_limit = 256 << 20 };
static size_t used;

static void *resize(void *user, void *old, size_t size)
{
    size_t previous = old ? malloc_size(old) : 0;
    if (size > heap_limit || used - previous > heap_limit - size) return NULL;
    void *p = realloc(old, size);
    if (p) used = used - previous + malloc_size(p);
    return p;
}

static void *allocate(void *user, size_t size) { return resize(user, NULL, size); }
static void release(void *user, void *ptr)
{
    if (ptr) { used -= malloc_size(ptr); free(ptr); }
}

int main(int argc, char **argv)
{
    if (argc != 4 || strcmp(argv[1], "xps")) return 1;
    int page = atoi(argv[2]), side = atoi(argv[3]);
    if (page < 1 || page > 100000 || side < 128 || side > 1600) return 1;
    alarm(9);
    unsigned char *bytes = malloc(input_limit + 1);
    if (!bytes) return 1;
    size_t length = fread(bytes, 1, input_limit + 1, stdin);
    if (ferror(stdin) || length > input_limit || length < 4 || memcmp(bytes, "PK\003\004", 4)) return 1;
    fz_alloc_context allocator = {NULL, allocate, resize, release};
    fz_context *ctx = fz_new_context(&allocator, NULL, 32 << 20);
    if (!ctx) return 1;
    // Process exits after one page, including on a parse or allocation error.
    fz_try(ctx) {
        fz_stream *in = fz_open_memory(ctx, bytes, length);
        fz_document *doc = xps_open_document_with_stream(ctx, in);
        int count = fz_count_pages(ctx, doc);
        if (page > count || count > 100000) exit(1);
        fz_page *sheet = fz_load_page(ctx, doc, page - 1);
        fz_rect box = fz_bound_page(ctx, sheet);
        float w = box.x1 - box.x0, h = box.y1 - box.y0;
        if (!isfinite(w) || !isfinite(h) || w < 0.1 || h < 0.1) exit(1);
        float scale = side / fmaxf(w,h);
        fz_pixmap *pixels = fz_new_pixmap_from_page(ctx, sheet, fz_scale(scale,scale), fz_device_rgb(ctx), 0);
        fz_buffer *png = fz_new_buffer_from_pixmap_as_png(ctx, pixels, fz_default_color_params);
        unsigned char *data;
        size_t size = fz_buffer_storage(ctx, png, &data);
        uint32_t header = htonl(count);
        if (fwrite(&header, 1, 4, stdout) != 4 || fwrite(data, 1, size, stdout) != size) exit(1);
    }
    fz_catch(ctx) { return 1; }
    return fflush(stdout) != 0;
}
