package net.lotsofnotes.android;

import android.os.Handler;
import android.os.Looper;

// A second job can queue its retry acknowledgement behind the first job's completion.
public final class JobQueueCheck {
    public static void main(String[] args) throws Exception {
        if (Looper.getMainLooper() == null) Looper.prepareMainLooper();
        Class<?> service = Class.forName("net.lotsofnotes.android.LibraryJob");
        Object job = service.getDeclaredConstructor().newInstance();
        Handler main = (Handler) service.getDeclaredField("main").get(job);
        Runnable retry = () -> {};
        main.post(retry);
        java.lang.reflect.Method release = service.getDeclaredMethod("release");
        release.setAccessible(true);
        release.invoke(job);
        if (!main.hasCallbacks(retry)) throw new AssertionError("Lost retry for overlapping job");
        main.removeCallbacks(retry);
        System.out.println("PASS Android overlapping job acknowledgement survives release");
    }
}
