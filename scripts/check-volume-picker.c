// GTK test module loaded only by the isolated --volume debug process.
#include <gtk/gtk.h>
#include <string.h>

static gboolean drive(gpointer unused) {
    const char *fixture = g_getenv("STACKLAB_UI_FIXTURE");
    const char *path = g_getenv("STACKLAB_UI_ARCHIVE");
    GList *windows = gtk_window_list_toplevels();
    for (GList *it = windows; it; it = it->next) {
        GtkWidget *w = it->data;
        if (!GTK_IS_DIALOG(w) || !gtk_widget_get_visible(w)) continue;
        if (GTK_IS_FILE_CHOOSER(w)) {
            GtkFileChooser *fc = GTK_FILE_CHOOSER(w);
            if (!g_object_get_data(G_OBJECT(w), "fixture-selected")) {
                if (gtk_file_chooser_get_action(fc) == GTK_FILE_CHOOSER_ACTION_SAVE) {
                    g_autofree char *name = gtk_file_chooser_get_current_name(fc);
                    if (!name || !g_str_has_prefix(name, fixture)) continue;
                    g_autofree char *dir = g_path_get_dirname(path);
                    g_autofree char *base = g_path_get_basename(path);
                    gtk_file_chooser_set_current_folder(fc, dir);
                    gtk_file_chooser_set_current_name(fc, base);
                } else if (gtk_file_chooser_get_action(fc) == GTK_FILE_CHOOSER_ACTION_OPEN &&
                           g_file_test(path, G_FILE_TEST_IS_REGULAR)) {
                    gtk_file_chooser_set_filename(fc, path);
                } else continue;
                g_object_set_data(G_OBJECT(w), "fixture-selected", GINT_TO_POINTER(1));
                break;
            }
            g_autofree char *selected = gtk_file_chooser_get_filename(fc);
            if (g_strcmp0(selected, path) == 0)
                gtk_dialog_response(GTK_DIALOG(w), GTK_RESPONSE_ACCEPT);
            break;
        }
        if (GTK_IS_MESSAGE_DIALOG(w)) {
            g_autofree char *title = NULL, *message = NULL;
            g_object_get(w,"text",&title,"secondary-text",&message,NULL);
            if (!message) continue;
            // Only resolve or edit the temporary YAML. Never confirm lifecycle actions here.
            if (g_str_has_suffix(path, "/compose.yaml") && strstr(message,path) &&
                ((!g_strcmp0(title,"Review Compose project") && g_str_has_prefix(message,"Open ")) ||
                 (!g_strcmp0(title,"Docker Compose") &&
                   (g_str_has_prefix(message,"Show the original YAML from ") ||
                    g_str_has_prefix(message,"Validate edits to ") ||
                    g_str_has_prefix(message,"Replace "))))) {
                gtk_dialog_response(GTK_DIALOG(w), GTK_RESPONSE_OK);
                break;
            }
            g_autofree char *save = g_strdup_printf("Save %s from ",fixture);
            g_autofree char *restore = g_strdup_printf("Restore %s (Unix time ",fixture);
            g_autofree char *dest = g_strdup_printf("new volume %s-copy on ",fixture);
            if ((!g_strcmp0(title,"Back up volume") && g_str_has_prefix(message,save) && strstr(message,path)) ||
                (!g_strcmp0(title,"Restore volume") && g_str_has_prefix(message,restore) && strstr(message,dest))) {
                gtk_dialog_response(GTK_DIALOG(w), GTK_RESPONSE_OK);
                break;
            }
        }
    }
    g_list_free(windows);
    return G_SOURCE_CONTINUE;
}

G_MODULE_EXPORT void gtk_module_init(gint *argc, gchar ***argv) {
    if (g_getenv("STACKLAB_UI_FIXTURE") && g_getenv("STACKLAB_UI_ARCHIVE"))
        g_timeout_add(250,drive,NULL);
}
