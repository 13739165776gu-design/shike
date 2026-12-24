import javax.imageio.ImageIO;
import java.awt.*;
import java.awt.geom.Ellipse2D;
import java.awt.image.BufferedImage;
import java.io.File;

/**
 * 把一张「米色布纹底 + 黑墨线徽标」的整图，提取成 Android 启动图标。
 *
 * 步骤：
 *  1) 按亮度做 alpha 映射：布纹（亮）→ 透明，墨线（暗）→ 实心，保留笔触抗锯齿；
 *  2) 用非透明像素的包围盒自动框出徽标，扩一点留白后裁成正方形；
 *  3) 按各 density 输出 legacy / round（米色底）与 adaptive foreground（透明底，内容压进安全区）。
 *
 * 用法：java IconGen.java <源图> [输出res目录]
 *   只给源图时只打印尺寸与包围盒，不写文件。
 */
public class IconGen {
    private static final int INK_RGB = 0x1E1D1B;   // 统一墨色，避免半透明边缘染上米色
    private static final int PAPER_RGB = 0xE9E3D5; // 与 adaptive background 色保持一致
    private static final int MASTER = 1024;        // 母版边长，先放大再缩小，避免多次重采样糊掉

    private static final String[] DENS = {"mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"};
    private static final int[] LEGACY = {48, 72, 96, 144, 192};   // 48dp 图标
    private static final int[] FOREGROUND = {108, 162, 216, 324, 432}; // 108dp，含 18dp 外圈出血

    public static void main(String[] args) throws Exception {
        if (args.length < 1) {
            System.out.println("用法: java IconGen.java <源图> [输出res目录]");
            return;
        }
        BufferedImage src = ImageIO.read(new File(args[0]));
        int w = src.getWidth(), h = src.getHeight();
        System.out.println("源图 " + w + "x" + h);

        /* ---- 1. 亮度 → alpha ---- */
        int[] ink = new int[w * h];
        int minX = w, minY = h, maxX = -1, maxY = -1;
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int rgb = src.getRGB(x, y);
                double lum = 0.299 * ((rgb >> 16) & 255) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255);
                /* 实测该图：墨线主体 lum 0~47，布纹噪点 48~160。
                   分界压到 60~120，噪点全透明，只留笔触与抗锯齿边 */
                double alpha = 1.0 - clamp((lum - 60) / 60.0, 0, 1);
                if (alpha <= 0.02) continue;
                int a = (int) Math.round(alpha * 255);
                ink[y * w + x] = (a << 24) | INK_RGB;
                if (alpha > 0.6) { // 仅用接近实心的墨线决定包围盒，避免布纹噪点把框撑大
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (maxX < 0) throw new IllegalStateException("没找到墨线，检查阈值");

        int bw = maxX - minX + 1, bh = maxY - minY + 1;
        System.out.println("墨线包围盒 " + minX + "," + minY + "  " + bw + "x" + bh);

        /* ---- 2. 裁正方形母版：以包围盒中心为基准，边长留 22% 呼吸空间（内容约占 82%） ---- */
        int side = (int) Math.round(Math.max(bw, bh) * 1.22);
        int cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
        int sx = cx - side / 2, sy = cy - side / 2;

        BufferedImage inkImg = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        inkImg.setRGB(0, 0, w, h, ink, 0, w);

        BufferedImage crop = new BufferedImage(side, side, BufferedImage.TYPE_INT_ARGB);
        Graphics2D cg = crop.createGraphics();
        cg.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        cg.drawImage(inkImg, -sx, -sy, null); // 越界部分自然为透明
        cg.dispose();

        BufferedImage master = scale(crop, MASTER);
        System.out.println("母版 " + MASTER + "x" + MASTER + "，正方形来源 " + side + "px");

        if (args.length < 2) return;

        /* ---- 3. 落盘 ---- */
        String out = args[1];
        for (int i = 0; i < DENS.length; i++) {
            File dir = new File(out, "mipmap-" + DENS[i]);
            if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("建目录失败 " + dir);

            /* legacy 与 round：老启动器不裁形状，必须自带米色底，否则透明区会变黑 */
            writeOnPaper(master, LEGACY[i], new File(dir, "ic_launcher.png"));
            writeRound(master, LEGACY[i], new File(dir, "ic_launcher_round.png"));

            /* adaptive foreground：底由 background 层提供，这里只留墨线。
               母版已含 18% 留白，再压到 74% → 徽标实际约 61%，正好落在 66/108 的安全区内 */
            BufferedImage fg = new BufferedImage(FOREGROUND[i], FOREGROUND[i], BufferedImage.TYPE_INT_ARGB);
            Graphics2D g = fg.createGraphics();
            g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            int pad = (int) Math.round(FOREGROUND[i] * 0.13);
            g.drawImage(master, pad, pad, FOREGROUND[i] - pad * 2, FOREGROUND[i] - pad * 2, null);
            g.dispose();
            ImageIO.write(fg, "png", new File(dir, "ic_launcher_foreground.png"));

            System.out.println("  " + DENS[i] + ": legacy " + LEGACY[i] + " / foreground " + FOREGROUND[i]);
        }

        /* ---- 4. 可选：按现有 splash.png 的实际尺寸逐张重绘启动图 ---- */
        for (int i = 0; i < args.length; i++) {
            if (!"--splash".equals(args[i])) continue;
            int n = 0;
            File[] dirs = new File(out).listFiles(f -> f.isDirectory() && f.getName().startsWith("drawable"));
            if (dirs != null) {
                for (File dir : dirs) {
                    File f = new File(dir, "splash.png");
                    if (!f.exists()) continue;
                    BufferedImage old = ImageIO.read(f);
                    int sw = old.getWidth(), sh = old.getHeight();
                    BufferedImage img = new BufferedImage(sw, sh, BufferedImage.TYPE_INT_ARGB);
                    Graphics2D g = img.createGraphics();
                    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                    g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
                    g.setColor(new Color(PAPER_RGB));
                    g.fillRect(0, 0, sw, sh);
                    int logo = (int) Math.round(Math.min(sw, sh) * 0.30); // 与旧图比例一致：短边 30%
                    g.drawImage(master, (sw - logo) / 2, (sh - logo) / 2, logo, logo, null);
                    g.dispose();
                    ImageIO.write(img, "png", f);
                    n++;
                }
            }
            System.out.println("启动图已重绘 " + n + " 张");
        }
        System.out.println("完成 → " + out);
    }

    /** 米色底 + 居中墨线徽标，用于会被系统直接展示的传统图标 */
    private static void writeOnPaper(BufferedImage master, int size, File file) throws Exception {
        BufferedImage img = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        g.setColor(new Color(PAPER_RGB));
        g.fillRect(0, 0, size, size);
        g.drawImage(master, 0, 0, size, size, null);
        g.dispose();
        ImageIO.write(img, "png", file);
    }

    /** 米色圆形 + 居中墨线徽标，四角透明；给直接使用 round 图的老启动器 */
    private static void writeRound(BufferedImage master, int size, File file) throws Exception {
        BufferedImage img = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        Shape circle = new Ellipse2D.Float(0, 0, size, size);
        g.setClip(circle);
        g.setColor(new Color(PAPER_RGB));
        g.fill(circle);
        g.drawImage(master, 0, 0, size, size, null);
        g.dispose();
        ImageIO.write(img, "png", file);
    }

    private static BufferedImage scale(BufferedImage src, int size) {
        BufferedImage out = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = out.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        g.drawImage(src, 0, 0, size, size, null);
        g.dispose();
        return out;
    }

    private static double clamp(double v, double lo, double hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }
}
