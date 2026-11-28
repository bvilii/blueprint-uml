package chat.server;

/** Starts the chat server. (Test fixture: the thread patterns of a small chat server, no real data.) */
public class Main {
    public static void main(String[] args) throws Exception {
        ServerController controller = new ServerController();
        controller.startServer(9099);
    }
}
