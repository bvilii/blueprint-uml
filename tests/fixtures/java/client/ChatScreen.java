package chat.client;

public class ChatScreen {
    private int shown;

    public synchronized void show() {
        shown++;
    }

    public void onMessage(String text) {
        synchronized (this) {
            shown++;
        }
    }
}
