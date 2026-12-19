package net.lotsofnotes.android;
import android.app.*;
import android.content.*;
import android.media.*;
import android.os.IBinder;
import org.json.JSONObject;

// File access stays inside the app. The service notification never names the note.
public final class AudioService extends Service {
    private static MediaPlayer player;
    private static String token, resource;
    private static final android.os.Handler clock=new android.os.Handler(android.os.Looper.getMainLooper());
    private static int loopStart, loopEnd;
    private static final Runnable boundary=new Runnable() {
        @Override public void run() {
            if (player==null || !player.isPlaying() || loopEnd==0) return;
            int position=player.getCurrentPosition();
            if (position>=loopEnd || position<loopStart-40) player.seekTo(loopStart,MediaPlayer.SEEK_CLOSEST);
            clock.postDelayed(this,80);
        }
    };
    private static void repeat(JSONObject p,boolean restart) {
        clock.removeCallbacks(boundary);
        boolean enabled=p.optBoolean("repeat");
        player.setLooping(enabled);
        loopStart=Math.max(0,(int)Math.round(p.optDouble("loopStart",0)*1000));
        loopEnd=Math.min(player.getDuration(),(int)Math.round(p.optDouble("loopEnd",0)*1000));
        if (!enabled || loopEnd-loopStart<500) {loopEnd=0;return;}
        int position=player.getCurrentPosition();
        if (restart || position<loopStart || position>=loopEnd)
            player.seekTo(loopStart,MediaPlayer.SEEK_CLOSEST);
        clock.postDelayed(boundary,80);
    }
    static void release(Context context) {
        clock.removeCallbacks(boundary);
        if (player!=null) {
            try { context.getSharedPreferences("media",0).edit().putInt(resource,player.getCurrentPosition()).apply(); }
            catch (IllegalStateException ignored) {}
            player.release();
            player=null;
        }
        context.stopService(new Intent(context,AudioService.class));
    }
    static JSONObject command(MainActivity owner, JSONObject p) throws Exception {
        String action=p.getString("action"), id=p.getString("id"), key=p.getString("token");
        if (action.equals("play") && (player==null || !key.equals(token))) {
            release(owner);
            MediaPlayer next=new MediaPlayer();
            try {
                next.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build());
                next.setDataSource(owner.file(id).getAbsolutePath());
                next.prepare();
                int resume=owner.getSharedPreferences("media",0).getInt(id,(int)(1000*p.optDouble("resume",0)));
                if (resume>0 && resume<next.getDuration()) next.seekTo(resume);
            } catch (Exception e) {next.release();throw e;}
            player=next; token=key; resource=id;
            Context ctx=owner.getApplicationContext();
            player.setOnCompletionListener(mp->{
                if (player!=mp) return;
                ctx.getSharedPreferences("media",0).edit().remove(id).apply();
                ctx.stopService(new Intent(ctx,AudioService.class));
            });
        }
        if (player==null || !key.equals(token) || !id.equals(resource)) return null;
        switch (action) {
            case "stop": release(owner);return null;
            case "play":
                owner.startForegroundService(new Intent(owner,AudioService.class));
                player.start();
                repeat(p,false);break;
            case "repeat": repeat(p,true);break;
            case "pause":
                player.pause();
                owner.stopService(new Intent(owner,AudioService.class));break;
            case "seek": player.seekTo(Math.max(0,Math.min(player.getDuration(),(int)(1000*p.getDouble("time")))));break;
        }
        if (p.has("speed") && player.isPlaying())
            player.setPlaybackParams(player.getPlaybackParams().setSpeed((float)Math.max(.5,Math.min(2,p.getDouble("speed")))));
        if (p.has("volume")) {
            float volume=(float)Math.max(0,Math.min(1,p.getDouble("volume")));
            player.setVolume(volume,volume);
        }
        return new JSONObject().put("time",player.getCurrentPosition()/1000.0)
            .put("duration",player.getDuration()/1000.0).put("playing",player.isPlaying());
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        if ("pause".equals(intent.getAction())) {
            if (player!=null) player.pause();
            stopSelf(); return START_NOT_STICKY;
        }
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel("audio","Audio playback",NotificationManager.IMPORTANCE_LOW));
        PendingIntent pause=PendingIntent.getService(this,1,new Intent(this,AudioService.class).setAction("pause"),PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE);
        startForeground(24,new Notification.Builder(this,"audio").setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("Lots of Notes").setContentText("Playing audio").setContentIntent(open)
            .addAction(new Notification.Action.Builder(null,"Pause",pause).build()).build());
        if (player==null || !player.isPlaying()) stopSelf();
        return START_NOT_STICKY;
    }
    @Override public IBinder onBind(Intent i) {return null;}
}
