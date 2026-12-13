import os
import certifi

os.environ.setdefault("SSL_CERT_FILE", certifi.where())
from datetime import timedelta

from dotenv import load_dotenv
from graphdatascience.session import (
    AuraAPICredentials,
    DbmsConnectionInfo,
    GdsSessions,
    SessionMemory,
)

load_dotenv()


def run_gds_pipeline(store_id: str = "default") -> dict[str, int]:
    """Run Aura Graph Data Science batch algorithms for a store and backfill customer personas."""
    sessions = GdsSessions(
        api_credentials=AuraAPICredentials(
            client_id=os.environ["CLIENT_ID"],
            client_secret=os.environ["CLIENT_SECRET"],
        )
    )

    db_connection = DbmsConnectionInfo(
        uri=os.environ["NEO4J_URI"],
        username=os.environ["NEO4J_USERNAME"],
        password=os.environ["NEO4J_PASSWORD"],
    )

    gds = sessions.get_or_create(
        session_name=f"d2c-merchandising-{store_id}",
        memory=SessionMemory.m_2GB,
        db_connection=db_connection,
        ttl=timedelta(minutes=30),
    )

    try:
        gds.verify_connectivity()

        # Clear stale bundle edges for this store so re-runs stay idempotent
        gds.run_cypher(
            """
            MATCH (a:Product)-[r:SIMILAR_BUNDLE]->(b:Product)
            WHERE a.store_id = $store_id OR (a.store_id IS NULL AND $store_id = 'default')
            DELETE r
            """,
            params={"store_id": store_id},
        )

        # 1. Node Similarity on Product -> Customer to uncover cross-order bundles
        G_sim, _ = gds.graph.project.cypher(
            graph_name="bipartite-purchases",
            node_query="""
                MATCH (n)
                WHERE (n:Product OR n:Customer)
                  AND (n.store_id = $store_id OR (n.store_id IS NULL AND $store_id = 'default'))
                RETURN id(n) AS id, labels(n) AS labels
            """,
            relationship_query="""
                MATCH (p:Product)-[r:PURCHASED_BY]->(c:Customer)
                WHERE p.store_id = $store_id OR (p.store_id IS NULL AND $store_id = 'default')
                RETURN id(p) AS source, id(c) AS target, type(r) AS type
            """,
            parameters={"store_id": store_id},
        )
        sim_res = gds.node_similarity.write(
            G_sim,
            write_relationship_type="SIMILAR_BUNDLE",
            write_property="score",
            similarity_cutoff=0.15,
            top_k=5,
        )
        print(f"Node Similarity wrote {sim_res.relationships_written} SIMILAR_BUNDLE edges.")
        gds.graph.drop(G_sim)

        # 2. Article Rank on Later -> Earlier edges weighted by LTV (downstream margin + transitions)
        G_seq, _ = gds.graph.project.cypher(
            graph_name="repeat-journeys",
            node_query="""
                MATCH (p:Product)
                WHERE p.store_id = $store_id OR (p.store_id IS NULL AND $store_id = 'default')
                RETURN id(p) AS id, ['Product'] AS labels
            """,
            relationship_query="""
                MATCH (later:Product)-[r:FOLLOWED_FROM]->(earlier:Product)
                WHERE later.store_id = $store_id OR (later.store_id IS NULL AND $store_id = 'default')
                RETURN id(later) AS source, id(earlier) AS target,
                       coalesce(r.ltv_weight, r.transitions, 1.0) AS weight,
                       type(r) AS type
            """,
            parameters={"store_id": store_id},
        )
        ar_res = gds.article_rank.write(
            G_seq,
            write_property="gateway_score",
            relationship_weight_property="weight",
        )
        print(f"Article Rank scored {ar_res.node_properties_written} products.")
        gds.graph.drop(G_seq)

        # 3. Louvain on the new SIMILAR_BUNDLE network to group buyer personas
        G_comm, _ = gds.graph.project.cypher(
            graph_name="bundle-network",
            node_query="""
                MATCH (p:Product)
                WHERE p.store_id = $store_id OR (p.store_id IS NULL AND $store_id = 'default')
                RETURN id(p) AS id, ['Product'] AS labels
            """,
            relationship_query="""
                MATCH (a:Product)-[r:SIMILAR_BUNDLE]->(b:Product)
                WHERE a.store_id = $store_id OR (a.store_id IS NULL AND $store_id = 'default')
                RETURN id(a) AS source, id(b) AS target, r.score AS score, type(r) AS type
            """,
            parameters={"store_id": store_id},
        )
        louvain_res = gds.louvain.write(
            G_comm,
            write_property="persona_cluster",
            relationship_weight_property="score",
        )
        print(f"Louvain detected {louvain_res.community_count} buyer-persona clusters.")

        # 4. Betweenness Centrality on SIMILAR_BUNDLE to surface cross-persona Bridge SKUs
        bw_res = gds.betweenness.write(
            G_comm,
            write_property="bridge_score",
        )
        print(f"Betweenness scored {bw_res.node_properties_written} bridge SKUs.")
        gds.graph.drop(G_comm)

        # 4. Backfill Customer.persona_cluster from their most-purchased product cluster
        gds.run_cypher(
            """
            MATCH (p:Product)-[r:PURCHASED_BY]->(c:Customer)
            WHERE (c.store_id = $store_id OR (c.store_id IS NULL AND $store_id = 'default'))
              AND p.persona_cluster IS NOT NULL
            WITH c, p.persona_cluster AS cluster, sum(r.total_qty) AS qty
            ORDER BY qty DESC
            WITH c, collect(cluster)[0] AS top_cluster
            SET c.persona_cluster = top_cluster
            """,
            params={"store_id": store_id},
        )

        return {
            "similar_bundles_written": int(sim_res.relationships_written),
            "products_scored": int(ar_res.node_properties_written),
            "persona_clusters": int(louvain_res.community_count),
            "bridge_skus_scored": int(bw_res.node_properties_written),
        }
    finally:
        gds.delete()
        print("Aura GDS session deleted.")


if __name__ == "__main__":
    run_gds_pipeline()
