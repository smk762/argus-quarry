# INVARIANTS.md — argus-quarry

What must never happen in this repo, and the check that catches it. Each row names its check, so a failing test
names its row: fix the change, not the test. Add a row with every new check; a rule no check fully covers stays in
CLAUDE.md's "Must never happen (gaps)" until one does. Tests are in `tests/`.

| Never | Enforced by |
|---|---|
| A downloader or archive decides licence policy (filters, or imports the gate) | `test_commons::test_commons_reports_a_non_free_licence_instead_of_filtering_it`, `test_commons::test_only_ingest_applies_licence_policy`, `test_ingest::test_non_free_licence_is_quarantined` |
| A licence label is accepted on a substring, or a negated / qualified label is accepted | `test_models::test_normalise_licence` |
| Anything but `sha256` dedups; `phash` drives dedup | `test_ingest::test_exact_duplicate_bytes_are_deduped`, `test_ingest::test_a_matching_phash_never_dedups` |
| A read path mutates the pool, or reads past an un-checkpointed WAL | `test_server::test_read_only_home_with_a_hot_wal_is_unavailable_not_stale`, `test_server::test_legacy_pool_served_read_only_is_unavailable_not_500`, `test_store::test_open_readable_rejects_an_unmigrated_pool` |
| The server gains a write route other than the opt-in fetch | `test_server::test_no_mutation_endpoints` (`OPT_IN_WRITE_ROUTES`) |
| A fetch runs without `QUARRY_ALLOW_FETCH=1` | `test_archives::test_fetch_refused_returns_slice_and_command` |
| A write route runs without `ARGUS_QUARRY_API_TOKEN` when one is set, or with none set on a server bound off loopback (cortex ADR-0012), or `serve` binds off loopback by default | `test_archives::test_an_armed_fetch_without_its_token_is_401_and_lands_nothing`, `test_archives::test_off_loopback_without_a_token_every_write_is_503_and_names_the_variable`, `test_archives::test_a_set_token_is_required_on_loopback_too`, `test_cli::test_serve_binds_loopback_by_default_and_writes_open_only_there` |
| Two fetches run at once (the second must get 409) | `test_archives::test_a_second_fetch_while_one_runs_is_409` |
| CORS grants POST to `*`, or credentials with `*` | `test_archives::test_cors_allows_post_only_when_fetch_is_enabled` |
| Archive code writes outside `$QUARRY_HOME`, or a reader sees a half-built index | `test_archives::test_archives_write_nothing_outside_quarry_home`, `test_archives::test_rebuild_replaces_index_atomically` |
| Megalith's licence label reads as CC0 | `test_archives::test_megalith_licence_label_reads_as_pd_never_cc0` |
| A Flickr upload year is named or labelled as a capture date (`upload_year`, `date_sources: flickr-upload`) | `test_upload_year::test_the_committed_table_is_monotone_measured_and_says_upload`, `test_upload_year::test_megalith_items_carry_an_upload_year_and_filter_on_it` |
| A museum date is attached by anything but an exact image match (`uuid5(URL, museum image URL)` = the PD12M filename), or loses its matched object id | `test_museum::test_pd12m_names_each_copy_uuid5_of_the_museum_image_url`, `test_museum::test_matched_pd12m_items_carry_the_museum_date_and_object` |
| The Flickr API key (`QUARRY_FLICKR_API_KEY`) reaches a repr, a log line or an error message | `test_flickr_dates::test_the_key_comes_from_the_environment_and_never_shows_in_a_repr`, `test_flickr_dates::test_the_api_key_never_reaches_an_error_message` |
| An alternate is tried on anything but `RemoteGone` (unless preferred), or `remote_url` is rewritten | `test_mirror::test_mirror_is_not_tried_when_flickr_fails_for_other_reasons`, `test_mirror::test_deleted_flickr_photo_lands_from_the_mirror`, `test_mirror::test_prefer_mirror_skips_flickr` |
| A `#bytes=` range accepts a `200` (a whole shard) | `test_mirror::test_ranged_download_refuses_a_server_that_ignores_range` |
| A resumed download splices two different files | `test_net::test_a_changed_resource_restarts_instead_of_splicing`, `test_net::test_a_206_at_the_wrong_offset_is_never_appended` |
| A request skips the per-source rate limit or the polite `User-Agent` | `test_net::test_every_request_is_paced_and_carries_the_user_agent` |
| `fetch_public_domain_metadata.py` downloads a photo or tar shard | `test_fetch_metadata::test_no_part_ever_fetches_a_photo` |
| `$DATASET_DIR` overlaps `$QUARRY_HOME` | `test_export::test_export_refuses_a_dest_that_overlaps_the_pool` |
| Export reads outside `images/` or writes outside the dest | `test_export::test_export_refuses_a_row_whose_path_climbs_out` |
| A photo publishes without its provenance sidecar, or a person photo without `likeness_consent: false` | `test_export::test_export_writes_a_provenance_sidecar_per_file`, `test_export::test_export_marks_a_person_photo_as_not_consented` |
| The pre-0.2 aliases (`Person`, `PortraitRecord`, `load_people`, `people`) or legacy-pool migration break | `test_models::test_pre_0_2_aliases_stay_importable`, `test_cli::test_people_alias_still_works`, `test_store::test_migrates_legacy_people_schema` |
| A download streams past `max_file_bytes`, or an oversize file lands or is re-fetched under the same cap | `test_ingest::test_a_download_over_max_file_bytes_is_aborted_and_marked_oversize`, `test_ingest::test_an_oversize_row_is_skipped_until_the_cap_is_raised` |
| A file naming no EXIF device records `capture_medium: digital`, or the scanner rule lives anywhere but `argus_quarry.exif` | `test_ingest::test_a_file_naming_no_device_records_an_unknown_medium_never_digital`, `test_film_digital::test_the_script_and_ingest_share_one_scanner_rule` |
