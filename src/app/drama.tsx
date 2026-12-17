import { useRef } from "react";

import DramaWorkspace from "../components/DramaWorkspace";
import { saveCanvasProject, storageUrl, uploadFileToServer } from "../lib/api";
import { useAppStore } from "../lib/store";
import { CanvasNodeType, type CanvasNodeData, type CanvasProject } from "../lib/types";

function uid(p = "node") {
    return `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function DramaScreen() {
    const token = useAppStore((s) => s.token);
    const serverUrl = useAppStore((s) => s.serverUrl);
    const projectRef = useRef<CanvasProject | null>(null);

    async function appendNode(node: CanvasNodeData) {
        if (!token) throw new Error("先登录，再写入画布。");
        let project = projectRef.current;
        if (!project) {
            const now = new Date().toISOString();
            project = {
                id: uid("drama"),
                title: "短剧 Agent",
                createdAt: now,
                updatedAt: now,
                nodes: [],
                connections: [],
            };
        }
        const next: CanvasProject = {
            ...project,
            updatedAt: new Date().toISOString(),
            nodes: [...project.nodes, node],
        };
        projectRef.current = next;
        await saveCanvasProject(serverUrl, token, next);
    }

    function nextPosition() {
        const count = projectRef.current?.nodes.length ?? 0;
        return { x: 100 + (count % 3) * 250, y: 100 + Math.floor(count / 3) * 280 };
    }

    const sink = token
        ? {
              addText: async (title: string, content: string) => {
                  await appendNode({
                      id: uid("text"),
                      type: CanvasNodeType.Text,
                      title: title.slice(0, 24),
                      position: nextPosition(),
                      width: 220,
                      height: 140,
                      metadata: { status: "success", content },
                  });
              },
              addImage: async (title: string, uri: string, prompt: string, assetKey?: string) => {
                  let finalUri = uri;
                  let storageKey: string | undefined;
                  if (/^(data:|file:)/i.test(uri)) {
                      const key = await uploadFileToServer(serverUrl, token, uri, `drama-${Date.now()}`);
                      if (key) {
                          storageKey = key;
                          finalUri = storageUrl(serverUrl, key) || uri;
                      }
                  }
                  const existing = assetKey
                      ? projectRef.current?.nodes.find((n) => n.metadata?.assetKey === assetKey)
                      : undefined;
                  if (existing && projectRef.current) {
                      const current = projectRef.current;
                      const nextProject: CanvasProject = {
                          ...current,
                          updatedAt: new Date().toISOString(),
                          nodes: current.nodes.map((n) =>
                              n.id === existing.id
                                  ? {
                                        ...n,
                                        title: title.slice(0, 24),
                                        metadata: {
                                            ...n.metadata,
                                            status: "success",
                                            prompt,
                                            references: [finalUri],
                                            storageKey: storageKey ?? n.metadata?.storageKey,
                                            model: "drama",
                                            assetKey,
                                        },
                                    }
                                  : n,
                          ),
                      };
                      projectRef.current = nextProject;
                      await saveCanvasProject(serverUrl, token, nextProject);
                      return;
                  }
                  await appendNode({
                      id: uid("image"),
                      type: CanvasNodeType.Image,
                      title: title.slice(0, 24),
                      position: nextPosition(),
                      width: 150,
                      height: 168,
                      metadata: {
                          status: "success",
                          prompt,
                          references: [finalUri],
                          storageKey,
                          model: "drama",
                          assetKey,
                      },
                  });
              },
              addVideo: async (title: string, uri: string, prompt: string) => {
                  await appendNode({
                      id: uid("video"),
                      type: CanvasNodeType.Video,
                      title: title.slice(0, 24),
                      position: nextPosition(),
                      width: 220,
                      height: 390,
                      metadata: {
                          status: "success",
                          prompt,
                          content: uri,
                          references: [uri],
                      },
                  });
              },
          }
        : undefined;

    return <DramaWorkspace sink={sink} />;
}
