// @DOC Socket hook to track user activity - increments usage counter on any socket event per user/project
export default async function ({ socket }) {
    socket.onAny(async (eventName, ...args) => {
        const username = socket.data.username;
      	const project = socket.data.project;

      	if (!project) return;

		this.store.Usagelog.note({ username, project });
      

    });
}
