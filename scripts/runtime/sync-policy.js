'use strict';

module.exports = async function configureSync(settings) {
    const migrateDownloads = settings.value('sync.resourceDownloadMode') !== 'manual';
    const enableSync = !(settings.value('sync.interval') > 0);
    if (!migrateDownloads && !enableSync) return;
    if (migrateDownloads) {
        // On an upgrade, Joplin may have queued every link in previously opened
        // notes. Remove only unfinished incoming requests. A completed fetch
        // has native fetch_status 2. Leave the files and upload records alone.
        await settings.db().exec(
            'DELETE FROM resources_to_download WHERE resource_id IN ' +
            '(SELECT resource_id FROM resource_local_states WHERE fetch_status <> 2)'
        );
        settings.setValue('sync.resourceDownloadMode', 'manual');
    }
    if (enableSync) settings.setValue('sync.interval', 300);
    await settings.saveAll();
};
